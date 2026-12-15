# SPDX-License-Identifier: MPL-2.0
"""Index companion pieces from the selected mapping tools and tile definitions."""
from collections import Counter, defaultdict
from itertools import chain
import re

from editor_variants import CONFIG, _read, _tile

_DIRECTION = {"W":"West", "N":"North", "E":"East", "S":"South",
              "NW":"NW", "NE":"NE", "SW":"SW", "SE":"SE"}
_COORD = re.compile(r"\d{1,3},\d{1,3}")
_FENCE = {
    "west1":("Fence","West"), "west2":("Fence","West 2"),
    "north1":("Fence","North"), "north2":("Fence","North 2"),
    "nw":("Fence","Corner"), "post":("Fence","Post"),
    "gate-space-w":("Gate openings","West"), "gate-space-n":("Gate openings","North"),
    "gate-door-w":("Gates","West"), "gate-door-n":("Gates","North"),
}


def _records(filename, key):
    try:
        return _read(CONFIG/filename).get(key,[])
    except (OSError, ValueError, IndexError):
        return []


def _edges(row, section=""):
    for key, value in row.items():
        if isinstance(value,list):
            for child in value:
                yield from _edges(child,(section+" "+key.capitalize()).strip())
        elif key not in ("label","name","layer"):
            yield [_tile(value),section or "Edges",key.upper().replace("JOIN","join")]


def _outdoor():
    for row in _records("Fences.txt","fence"):
        name=row.get("label","Fence")
        parts=[[_tile(row.get(key,"")),section,role] for key,(section,role) in _FENCE.items()]
        yield dict(kind="fence", name=name if "Fence" in name else name+" Fence",
                   tags="fencing", pieces=parts)
    for filename,key,kind,tags in (
            ("Roads.txt","lines","road","traffic lines road markings"),
            ("Edges.txt","edges","edge","edges corners"),
            ("Curbs.txt","curb","curb","road curb pavement sidewalk")):
        for row in _records(filename,key):
            name=row.get("label") or row.get("name") or kind.title()
            yield dict(kind=kind, name=name, tags=tags, pieces=list(_edges(row)))


def _name(props):
    group=props.get("GroupName","").strip()
    item=props.get("CustomName","").strip()
    if item.startswith(group+" "):
        return item
    return (group+" "+item).strip()


def _common(names):
    counts=Counter(n for n in names if n)
    return counts.most_common(1)[0][0] if counts else ""


def _furniture(props):
    for group in _records("BuildingFurniture.txt","group"):
        label=group.get("label","Furniture")
        if label in ("Walls - Low","Walls - Roof"):
            continue
        tags=label+" cupboard kitchen" if "Wall Cabinets" in label else label
        for i, item in enumerate(group.get("furniture",[]),1):
            # BuildingEd sometimes stores several designs (notably rug colours)
            # in different orientation slots. Keep each complete footprint, and
            # keep explicit sets of straight pieces and corners together.
            designs=defaultdict(list)
            corners=item.get("corners")=="true"
            for entry in item.get("entry",[]):
                parts=[(_tile(v),k) for k,v in entry.items() if _COORD.fullmatch(k)]
                available=[(t,k) for t,k in parts if t in props]
                if not available:
                    continue
                names={_name(props[t]) for t,k in available}
                # Some sample layouts put another rug's centre inside this
                # border. The dedicated corners record is a better match.
                if label=="Floors - Rugs" and not corners and len(names)>1:
                    continue
                title=_common(_name(props[t]) for t,k in available)
                orient=entry.get("orient","")
                faces={props[t].get("Facing") for t,k in available}
                direction=next(iter(faces)) if len(faces)==1 and None not in faces else orient
                face=_DIRECTION.get(direction,"Part")
                for tile,pos in available:
                    if len(parts)>1:
                        section,role=face,pos
                    else:
                        section="Corners" if corners and len(orient)==2 else "Parts"
                        role=face
                    designs["" if corners else title].append([tile,section,role])
            for title, parts in designs.items():
                name=title or _common(_name(props[t]) for t,_,_ in parts)
                yield dict(kind="furniture", name=name or f"{label.split(' - ',1)[-1]} {i}",
                           tags=tags, pieces=parts)


def _unambiguous(rows):
    # Repeated facings can mean interchangeable colours or different objects.
    # Only join them into one assembly if every face has a complete grid.
    positions=defaultdict(set)
    for tile,face,pos in rows:
        if face not in _DIRECTION or not _COORD.fullmatch(pos):
            return False
        xy=tuple(map(int,pos.split(",")))
        if xy in positions[face]:
            return False
        positions[face].add(xy)
    dimensions=set()
    for points in positions.values():
        width=max(x for x,y in points)+1
        height=max(y for x,y in points)+1
        if width*height!=len(points):
            return False
        dimensions.add(tuple(sorted((width,height))))
    return len(dimensions)==1


def _objects(props):
    grouped=defaultdict(list)
    for tile, p in props.items():
        if not p.get("CustomName") or not (p.get("GroupName") or "SpriteGridPos" in p):
            continue
        key=(tile.rsplit("_",1)[0],p.get("GroupName"),p["CustomName"],"SpriteGridPos" in p)
        grouped[key].append((tile,p.get("Facing"),p.get("SpriteGridPos","0,0")))
    for rows in grouped.values():
        if len(rows)<2 or not _unambiguous(rows):
            continue
        grid=any(pos!="0,0" for _,_,pos in rows)
        parts=[[t,_DIRECTION[face],pos] if grid else [t,"Parts",_DIRECTION[face]]
               for t,face,pos in rows]
        yield dict(kind="object",name=_name(props[rows[0][0]]),tags="multi-tile" if grid else "facing",
                   pieces=parts)


def groups(catalog):
    """Yield independent sets. A shared tile never joins two different designs."""
    # BuildingTiles owns these structures. Keep their generic references
    # (e.g. low wall planters) out of decorative or furniture searches.
    reserved={_tile(value) for section in _records("BuildingTiles.txt","category")
              if section.get("name")!="grime_floor"
              for entry in section.get("entry",[]) for value in entry.values()
              if isinstance(value,str)}
    props={f"{sheet}_{n}":meta.get("props",{}).get(str(n),{})
           for sheet,meta in catalog.items() if not sheet.startswith("walls_exterior_house_low_")
           for n in meta["tiles"] if f"{sheet}_{n}" not in reserved}
    # A planter can borrow a street curb or a machine can sit on a grime
    # overlay. Keep those shared accessories in their own definitions.
    outdoor=list(_outdoor())
    shared={t for row in outdoor if row["kind"]!="fence" for t,_,_ in row["pieces"]}
    sets=[]
    for row in chain(outdoor,_furniture(props),_objects(props)):
        unique={}
        for piece in row["pieces"]:
            if piece[0] in shared and row["kind"] in ("furniture","object"):
                continue
            if piece[0] in props:
                unique.setdefault(piece[0],piece)
        if len(unique)>1:
            row["pieces"]=list(unique.values())
            sets.append((frozenset(unique),row))

    # Prefer the complete set when another definition only repeats a subset,
    # e.g. a fence pair without its gates or a single facing of a bed.
    memberships=defaultdict(list)
    for ids,row in sorted(sets,key=lambda pair:-len(pair[0])):
        smallest=min(ids,key=lambda t:len(memberships[t]))
        if any(ids<=old for old in memberships[smallest]):
            continue
        for tile in ids:
            memberships[tile].append(ids)
        yield row
