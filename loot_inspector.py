# SPDX-License-Identifier: MPL-2.0
"""Return just the installed loot definitions relevant to one compartment."""
from editor_model import ensure
from loot_tables import tables


def _sections(room, name, container):
    # A room's all rule is additive. An explicit empty mapping still counts
    # as a match and must never pull in the global fallback.
    if not isinstance(room, dict) or "items" in room:
        return []
    rows=[]
    for key in dict.fromkeys(("all",container,"other")):
        rule=room.get(key)
        if isinstance(rule,dict):
            rows.append({"room":name, "type":key, "rule":rule})
            if key!="all":
                break
    return rows


def distributions(data):
    ensure(isinstance(data,dict) and set(data)=={"room","container"} and
           isinstance(data["room"],str) and len(data["room"])<=80 and
           isinstance(data["container"],str) and 0<len(data["container"])<=128,
           "Invalid room or container type.")
    rooms,pools=tables()
    room,kind=data["room"],data["container"]
    sections=_sections(rooms.get(room),room,kind) if room else []
    if not sections:
        sections=_sections(rooms.get("all"),"all",kind)
    result={"sections":sections}
    comparison=[]
    # LootZed prefers room.other to a global type-specific rule. Let the
    # mapper inspect the latter separately, never mix it into the preview.
    if any(s["type"]=="other" and s["room"]!="all" for s in sections):
        comparison=[s for s in _sections(rooms.get("all"),"all",kind) if s["type"]==kind]
        if comparison:
            result["comparison"]=comparison
    names={row["name"] for section in sections+comparison
           for row in section["rule"].get("procList",[])
           if isinstance(row,dict) and isinstance(row.get("name"),str)}
    result["pools"]={k:pools[k] for k in names if k in pools}
    return result
