# SPDX-License-Identifier: MPL-2.0
"""Generate an ordinary B42 Lua map component for structural edits to populated cells."""
import json
from pathlib import Path
from editor_model import ensure


def _literal(value):
    """Serialize data only. Project text never becomes Lua identifiers or code."""
    if isinstance(value, str):
        ensure(all(ord(c) >= 32 for c in value), "Unsupported control character in room data.")
        return json.dumps(value, ensure_ascii=False)
    if type(value) is int:
        return str(value)
    if isinstance(value, (list, tuple)):
        return "{" + ",".join(map(_literal, value)) + "}"
    ensure(isinstance(value, dict) and set(value) <= {"before", "after", "name", "rects", "z", "objects"},
           "Unexpected field in room update.")
    return "{" + ",".join(k+"="+_literal(v) for k, v in value.items()) + "}"


def install(doc, folder, version, title, summary):
    from room_plans import runtime_plan
    updates = runtime_plan(doc, folder)
    if not updates:
        return
    counts = dict(added=0, removed=0, updated=0)
    for edit in updates:
        counts["updated" if edit["before"] and edit["after"] else
               "added" if edit["after"] else "removed"] += 1
    script = Path(__file__).with_name("room_mod.lua").read_text(encoding="utf-8")
    lua = version / "media/lua/shared"
    lua.mkdir(parents=True, exist_ok=True)
    path = lua / ("ZMRooms_" + doc["id"] + ".lua")
    with path.open("x", encoding="utf-8", newline="\n") as f:
        f.write("-- Generated from the verified native room table for this map.\n")
        f.write("local mapName = " + _literal(title) + "\nlocal changes = {\n")
        for row in updates:
            f.write("    " + _literal(row) + ",\n")
        f.write("}\n" + script)
    summary["roomChanges"] = counts
