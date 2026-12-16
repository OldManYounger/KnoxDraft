# SPDX-License-Identifier: MPL-2.0
"""Read-only B42 cell imports. No caller can supply an input path or an output path here."""
from collections import Counter
from functools import lru_cache
from hashlib import sha256
from pathlib import Path
import re
from uuid import uuid4

from cell_reader import read_cell
from editor_assets import catalog
from editor_model import LAYERS, check, ensure, ints, valid_tile

from mapper_paths import GAME
SOURCE = GAME/"media/maps/Muldraugh, KY"
STACKS = tuple(f"Stack{i:02}" for i in range(1, 33))
ORDER = {k:i for i,k in enumerate((*LAYERS,*STACKS))}
COMPANIONS = ("objects.lua", "worldmap.xml", "worldmap.xml.bin", "worldmap-forest.xml",
              "worldmap-forest.xml.bin", "streets.xml", "basements.lua", "roomtones.lua",
              "regions.lua", "worldmap-annotations.lua", "WorldGenOverride.lua", "spawnpoints.lua")


def coordinates(origin, size):
    ensure(ints(origin,2) and ints(size,2) and all(0<=v<=999 for v in origin)
           and all(1<=v<=4 for v in size), "Choose a valid origin and one to four cells per side.")
    for j in range(size[1]):
        for i in range(size[0]):
            yield origin[0]+i, origin[1]+j


def check_metadata(doc):
    """Check serialized preview and ordering data independently of installed-file hashes."""
    v = doc["vanilla"]
    fields = {"origin", "size", "hashes", "stats", "patterns", "order"}
    ensure(isinstance(v, dict) and fields <= v.keys() <= fields | {"roomVersion"}
           and ints(v["origin"], 2) and v["origin"] == doc["origin"]
           and ints(v["size"], 2) and v["size"] == doc["size"],
           "Invalid vanilla reference or changed bounds. Import again as a separate copy.")
    ensure("roomVersion" not in v or (type(v["roomVersion"]) is int and v["roomVersion"] == 1),
           "Unsupported native room references.")
    files = set(COMPANIONS)
    for x, y in coordinates(v["origin"], v["size"]):
        files.update((f"{x}_{y}.lotheader", f"world_{x}_{y}.lotpack",
                      f"chunkdata_{x}_{y}.bin", f"maps/biomemap_{x}_{y}.png"))
    hashes = v["hashes"]
    ensure(isinstance(hashes, dict) and hashes.keys() <= files and
           all(isinstance(h, str) and re.fullmatch("[0-9a-f]{64}", h) for h in hashes.values()),
           "Invalid native file hashes.")

    # Older copies can omit statistics. Check every supplied value before it reaches the UI.
    stats = v["stats"]
    counts = {"buildings", "rooms", "positions", "tiles", "originalRectangles"}
    ensure(isinstance(stats, dict) and stats.keys() <= counts | {"minZ", "maxZ", "missing", "occupied", "safeSpawn"}
           and all(type(stats[k]) is int and 0 <= stats[k] < 2**32 for k in counts & stats.keys())
           and all(type(stats[k]) is int and -32 <= stats[k] <= 31 for k in ("minZ", "maxZ") if k in stats)
           and stats.get("minZ", -32) <= stats.get("maxZ", 31) and type(stats.get("safeSpawn", False)) is bool,
           "Invalid native statistics.")
    missing = stats.get("missing", [])
    ensure(isinstance(missing, list) and len(missing) <= 100000 and all(map(valid_tile, missing)),
           "Invalid missing sprite list.")
    w, h = v["size"]
    occupied = stats.get("occupied", [])
    cells = {f"{x},{y}" for x in range(w) for y in range(h)}
    ensure(isinstance(occupied, list) and len(occupied) <= len(cells)
           and all(isinstance(k, str) and k in cells for k in occupied), "Invalid occupied cells.")

    patterns, order = v["patterns"], v["order"]
    ensure(isinstance(patterns, list) and len(patterns) <= 65536 and isinstance(order, dict),
           "Invalid native layer order.")
    for row in patterns:
        ensure(isinstance(row, list) and 1 <= len(row) <= len(ORDER)
               and all(isinstance(k, str) and k in ORDER for k in row) and len(set(row)) == len(row),
               "Invalid native layer pattern.")
    position = re.compile(r"(0|-?[1-9][0-9]?):(0|[1-9][0-9]{0,3}),(0|[1-9][0-9]{0,3})")
    for key, index in order.items():
        m = isinstance(key, str) and position.fullmatch(key)
        ensure(m and -32 <= int(m[1]) <= 31 and int(m[2]) < 256*w and int(m[3]) < 256*h
               and type(index) is int and 0 <= index < len(patterns), "Invalid native layer order.")


def source_hashes(origin,size):
    hashes={}
    def digest(name,optional=False):
        path=SOURCE/name
        if optional and not path.exists():
            return
        ensure(path.is_file() and path.resolve().is_relative_to(SOURCE.resolve()),
               f"Missing native map file {name}. Pick a rectangle inside the map.")
        with path.open("rb") as f:
            import hashlib
            hashes[name]=hashlib.file_digest(f, "sha256").hexdigest()
    for x,y in coordinates(origin,size):
        key=f"{x}_{y}"
        for name in (key+".lotheader","world_"+key+".lotpack","chunkdata_"+key+".bin"):
            digest(name)
        digest("maps/biomemap_"+key+".png",True)
    for name in COMPANIONS:
        digest(name,True)
    return hashes


def verify_source(doc):
    meta=doc["vanilla"]
    ensure(meta.get("origin")==doc["origin"] and meta.get("size")==doc["size"],
           "A vanilla copy must keep its original footprint.")
    ensure(meta.get("hashes")==source_hashes(doc["origin"],doc["size"]),
           "The installed map differs from this project's source. Re-import it as a new project.")


@lru_cache(maxsize=100000)
def preferred(tile):
    name,_,idx=tile.rpartition("_")
    row=catalog().get(name,{})
    props=row.get("props",{}).get(idx,{})
    if name.startswith(("e_","f_","vegetation_","jumbo_tree","d_plants")):
        return "Vegetation"
    if "overlay" in name or "trafficlines" in name:
        return "FloorOverlay"
    if "frames" in name:
        return "Frames"
    if "solidfloor" in props or name.startswith(("floors_","blends_","ceilings_")):
        return "Floor"
    return {"Vegetation":"Vegetation","Walls":"Walls","Doors":"Doors","Windows":"Windows",
            "Roofs":"Roof","Fences":"Walls","Floors":"Floor","Terrain":"Floor"}.get(row.get("category"),"Furniture")


@lru_cache(maxsize=100000)
def _suffixes(stack,z):
    used=[]
    for i,tile in enumerate(stack):
        layer="Floor" if not i and z==0 else preferred(tile)
        if layer=="Floor" and layer in used:
            layer="FloorOverlay"
        if layer=="Furniture" and layer in used:
            layer="Furniture2"
        if layer in used:
            layer=next((name for name in STACKS if name not in used),None)
            ensure(layer, "A tile stack exceeds the supported layer count. No tiles were discarded.")
        used.append(layer)
    return tuple(used)


def stack_layers(stack,z):
    return list(_suffixes(tuple(stack),z))


def _spawn_ok(stack):
    if not stack or len(stack)>5:
        return False
    c=catalog()
    for i,tile in enumerate(stack):
        name,_,idx=tile.rpartition("_")
        row=c.get(name)
        if not row or int(idx) not in row["tiles"]:
            return False
        props=row["props"].get(idx,{})
        if not i and "solidfloor" not in props:
            return False
        if any(k in props for k in ("solid","solidtrans","tree","water","stairs","blocksplacement","BlocksPlacement")):
            return False
    return True


def room_views(room, cx, cy, index, origin):
    """Each clipped rectangle retains a reference to its actual header record."""
    ox, oy = (cx-origin[0])*256, (cy-origin[1])*256
    label = re.sub("[^a-zA-Z0-9 _-]", "_", room.name).strip()[:80] or "room"
    for x, y, w, h in room.rects:
        a, b = max(x, 0), max(y, 0)
        u, v = min(256, x+w), min(256, y+h)
        if a < u and b < v:
            yield dict(name=label, x=ox+a, y=oy+b, w=u-a, h=v-b, z=room.z,
                       source=f"v{cx}_{cy}_{index}")


def _decode(origin,size,ground=None):
    cells=[(x,y,read_cell(SOURCE,x,y)) for x,y in coordinates(origin,size)]
    if ground is None:
        common=Counter(stack[0] for _,_,c in cells for (_,_,z),stack in c.tiles.items() if not z).most_common(1)
        ground=common[0][0] if common else "blends_natural_01_32"
    layers,rooms,heat,order,patterns,voids={},[],{},{},{},{}
    stats=dict(buildings=0,rooms=0,positions=0,tiles=0,minZ=0,maxZ=0,missing=[])
    missing=set()
    art=catalog()
    midx,midy=[s*128 for s in size]
    spawn=[midx,midy,0]
    best=float("inf")
    for cx,cy,cell in cells:
        ox,oy=(cx-origin[0])*256,(cy-origin[1])*256
        stats["buildings"]+=len(cell.buildings)
        stats["rooms"]+=len(cell.rooms)
        stats["minZ"]=min(stats["minZ"],cell.min_z)
        stats["maxZ"]=max(stats["maxZ"],cell.max_z)
        stats["positions"]+=len(cell.tiles)
        for tile in cell.palette:
            name,_,idx=tile.rpartition("_")
            if idx not in art.get(name,{}).get("bounds",{}):
                missing.add(tile)
        for index,r in enumerate(cell.rooms):
            rooms.extend(room_views(r,cx,cy,index,origin))
        for (x,y),n in cell.heat.items():
            if n:
                heat[f"{ox//8+x},{oy//8+y}"]=n
        if sum(z==0 for _,_,z in cell.tiles)<65536:
            for x in range(256):
                for y in range(256):
                    if (x,y,0) not in cell.tiles:
                        voids[f"{x+ox},{y+oy}"]=1
        for (x,y,z),stack in cell.tiles.items():
            a,b=ox+x,oy+y
            pos=f"{a},{b}"
            stats["tiles"]+=len(stack)
            suffixes=_suffixes(tuple(stack),z)
            if len(stack)>1 and any(ORDER[u]>ORDER[v] for u,v in zip(suffixes,suffixes[1:])):
                order[f"{z}:{pos}"]=patterns.setdefault(suffixes,len(patterns))
            for layer,tile in zip(suffixes,stack):
                if layer=="Floor" and not z and tile==ground:
                    continue
                layers.setdefault(f"{z}_{layer}",{})[pos]=tile
            if not z:
                distance=(a-midx)**2+(b-midy)**2
                if distance<best and _spawn_ok(stack):
                    spawn=[a,b,0]
                    best=distance
    stats["originalRectangles"]=len(rooms)
    stats["occupied"]=[f"{x-origin[0]},{y-origin[1]}" for x,y,c in cells if c.buildings]
    stats["missing"]=sorted(missing)
    stats["safeSpawn"]=best<float("inf")
    data=dict(layers=layers,heat=heat,rooms=rooms,ground=ground,spawn=spawn)
    if voids:
        data["voids"]=voids
    return data,dict(origin=list(origin),size=list(size),stats=stats,roomVersion=1,
                     order=order,patterns=[list(s) for s in patterns])


def baseline(doc):
    return _decode(doc["origin"],doc["size"])[0]


def import_cells(origin,size):
    hashes=source_hashes(origin,size)
    data,meta=_decode(origin,size)
    meta.update(hashes=hashes)
    x,y=origin
    suffix=uuid4().hex[:8]
    doc=dict(version=1, name=f"Kentucky {x}-{y} {suffix}", id=f"ZM_KY_{x}_{y}_{suffix}",
             origin=list(origin),size=list(size),roads=[],parking=[],vanilla=meta,**data)
    verify_source(doc)
    return check(doc)
