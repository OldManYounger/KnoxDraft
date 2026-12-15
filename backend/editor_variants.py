# SPDX-License-Identifier: MPL-2.0
"""Derive reversible, single-square sprite substitutions from local B42 data."""
from collections import Counter, defaultdict
from pathlib import Path
import re

from PIL import Image

from mapper_paths import SUITE, SHEETS

CONFIG = SUITE/"config"
OVERLAYS = SHEETS/"Overlays2x.pack"
SOURCES = (Path(__file__), *(CONFIG/name for name in
           ("BuildingTiles.txt", "Fences.txt", "Roads.txt", "BuildingFurniture.txt")))
CARDINAL = ("N", "E", "S", "W")
DIAGONAL = ("NE", "SE", "SW", "NW")
CYCLES = (CARDINAL, DIAGONAL, ("N", "W"), ("E", "S"), ("N", "S"), ("E", "W"), ("NS", "EW"))
# Reflect world axes across the vertical centerline of the isometric sprite.
MIRROR = {"N":"W", "W":"N", "E":"S", "S":"E", "NE":"SW", "SW":"NE", "NS":"EW", "EW":"NS"}


def _read(path):
    """Read the braces and simple key/value fields of the mapping tool configs."""
    stack = [{}]
    tag = ""
    for line in path.read_text(encoding="utf-8-sig").splitlines():
        line = line.strip()
        if line == "{":
            child = {}
            stack[-1].setdefault(tag, []).append(child)
            stack.append(child)
        elif line == "}":
            stack.pop()
        elif "=" in line:
            key, value = line.split("=", 1)
            stack[-1][key.strip()] = value.strip()
        elif line:
            tag = line
    return stack[0]


def _tile(value):
    # BuildingEd writes e.g. "fixtures_doors_02_005" for sprite five.
    name, _, n = value.rpartition("_")
    return f"{name}_{int(n)}" if name and n.isdecimal() else None


def _configured():
    for section in _read(CONFIG/"BuildingTiles.txt")["category"]:
        if section["name"] in ("stairs", "roof_tops"):
            continue  # Require assembly of several parts.
        for entry in section.get("entry", []):
            for key in entry:
                if not key.startswith("North"):
                    continue
                suffix = key[5:]
                if "West"+suffix not in entry:
                    continue
                fields = {side[0]:_tile(entry[side+suffix]) for side in ("North","East","South","West")
                          if entry.get(side+suffix)}
                yield "BuildingTiles", fields
    for entry in _read(CONFIG/"Fences.txt")["fence"]:
        for n, w in (("north1","west1"), ("north2","west2"), ("gate-space-n","gate-space-w"),
                     ("gate-door-n","gate-door-w")):
            yield "Fences", {"N":_tile(entry.get(n,"")), "W":_tile(entry.get(w,""))}
    for line in _read(CONFIG/"Roads.txt")["lines"]:
        inner, outer = line["inner"][0], line["outer"][0]
        for parts in (inner,outer):
            yield "Roads", {"NS":_tile(parts["ns"]), "EW":_tile(parts["we"])}
        combined = {**inner, **outer}
        yield "Roads", {d:_tile(combined[d.lower()]) for d in DIAGONAL}
    for group in _read(CONFIG/"BuildingFurniture.txt")["group"]:
        for item in group.get("furniture", []):
            entries = item.get("entry", [])
            if not all(set(e)=={"orient","0,0"} for e in entries):
                continue
            faces = {e["orient"]:_tile(e["0,0"]) for e in entries}
            if len(faces)==len(entries):
                for cycle in (CARDINAL, DIAGONAL):
                    yield "BuildingFurniture", {d:faces[d] for d in cycle if d in faces}


def _defined(props):
    groups = defaultdict(list)
    for tile, p in props.items():
        if p.get("Facing") not in CARDINAL or not p.get("CustomName"):
            continue
        sheet = tile.rsplit("_",1)[0]
        groups[sheet,p.get("GroupName"),p["CustomName"]].append((p["Facing"],tile))
    for members in groups.values():
        group = dict(members)
        if len(members)==len(group):
            yield "Facing", group


def _facing(p):
    if p.get("Facing") in CARDINAL:
        return p["Facing"]
    # BuildingEd also uses its four positions for unrelated variations of
    # foliage and for fence corners. Require independent directional flags.
    directions = {side for side in CARDINAL if any(prefix+side in p for prefix in
                  ("attached", "Wall", "door", "window", "chair", "Hoppable", "collide"))}
    return directions.pop() if len(directions)==1 else None


def _mirrors(catalog):
    """Only pair named overlay sheets with a unique reflected alpha silhouette."""
    def shapes(name, reflect):
        shapes = defaultdict(list)
        path = OVERLAYS/(name+".png")
        if not path.is_file() or not path.resolve().is_relative_to(OVERLAYS.resolve()):
            return shapes
        with Image.open(path) as image:
            alpha = image.getchannel("A")
            for n in catalog[name]["tiles"]:
                x, y = n%8*128, n//8*256
                sprite = alpha.crop((x,y,x+128,y+256))
                bounds = sprite.getbbox()
                if not bounds:
                    continue
                sprite = sprite.crop(bounds)
                if min(sprite.size)<10:
                    continue
                if reflect:
                    sprite = sprite.transpose(Image.Transpose.FLIP_LEFT_RIGHT)
                shapes[sprite.size,sprite.tobytes()].append(f"{name}_{n}")
        return shapes

    for name in catalog:
        other = name+"_MIRRORED"
        if other not in catalog or not re.fullmatch(r"walls_house_[A-Za-z0-9_]+",name):
            continue
        left = shapes(name, True)
        right = shapes(other, False)
        for key, tiles in left.items():
            if len(tiles)==1 and len(right.get(key,()))==1:
                yield tiles[0], right[key][0]


def enrich(catalog):
    """Add per-sprite targets. Call once after all sheets and patches are loaded."""
    props = {}
    for name, meta in catalog.items():
        meta.pop("variants",None)
        if meta.get("defined") is False:
            continue
        for n in meta["tiles"]:
            p = meta["props"].get(str(n),{})
            if "SpriteGridPos" not in p:
                props[f"{name}_{n}"] = p

    def record(tile):
        sheet, slot = tile.rsplit("_",1)
        return catalog[sheet].setdefault("variants",{}).setdefault(slot,{})

    used = set()
    # Facing describes the game object. BuildingEd sometimes describes the
    # wall behind that object instead. Resolve explicit game facings first.
    for groups in (_defined(props), _configured()):
        candidates = {}
        for source, group in groups:
            if len(group) not in (2,4) or len(set(group.values())) != len(group):
                continue
            if any(tile not in props or tile in used for tile in group.values()):
                continue
            if len({tile.rsplit("_",1)[0] for tile in group.values()})>1:
                continue
            if any(len({props[t].get(key) for t in group.values()})>1 for key in
                   ("CustomName","GroupName","MoveType","solid","solidtrans","water",
                    "solidfloor","container","IsClosedState","tree")):
                continue
            if source=="BuildingFurniture":
                faces = {_facing(props[t]):t for t in group.values()}
                if None in faces or len(faces)!=len(group):
                    continue
                group = faces
            cycle = next((c for c in CYCLES if set(c)==group.keys()),None)
            if cycle:
                ids = tuple(group[d] for d in cycle)
                candidates.setdefault((cycle,ids),source)
        # Multiple competing matches for one sprite invalidate every affected
        # group. Never generate a one-way transition or guess by adjacent ID.
        counts = Counter(t for cycle,ids in candidates for t in ids)
        for (cycle,ids), source in candidates.items():
            if any(counts[t]>1 for t in ids):
                continue
            group = dict(zip(cycle,ids))
            for i, tile in enumerate(ids):
                direction = cycle[i]
                row = record(tile)
                row.update(cw=ids[(i+1)%len(ids)], ccw=ids[i-1], facing=direction, source=source)
                if MIRROR.get(direction) in group:
                    row["mirror"] = group[MIRROR[direction]]
            used.update(ids)
    for left,right in _mirrors(catalog):
        if left in props and right in props and left not in used and right not in used:
            record(left).update(mirror=right, source="Mirrored overlay")
            record(right).update(mirror=left, source="Mirrored overlay")
    return catalog
