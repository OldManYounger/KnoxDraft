# SPDX-License-Identifier: MPL-2.0
"""Index related sprite IDs from the selected local Build 42 installation."""
from collections import defaultdict
import re

from editor_variants import CONFIG, _read, _tile
from facade_sets import damage, overlays
from object_sets import groups as objects


# Display labels for BuildingEd's unnamed B42 house finishes, keyed by the
# west-facing full wall. Exterior house IDs omit the common prefix.
_HOUSE = "walls_exterior_house_"
_FINISH = {
    "01_0":"Blue-gray brick", "01_4":"Red brick", "01_16":"Brown brick",
    "01_20":"Weathered red brick", "01_32":"White siding", "01_48":"Brown siding",
    "01_52":"Dark red brick", "02_0":"Gray stone", "02_4":"Tan stone",
    "02_16":"Gray brick", "02_20":"Blue siding", "02_32":"Yellow siding",
    "02_36":"Gold brick", "02_48":"Cream brick", "02_52":"Green brick",
    "02_64":"Rust brick", "02_68":"Pink siding", "02_80":"Green siding",
    "02_84":"Peach brick", "02_96":"Ochre brick",
    "walls_interior_house_01_16":"Blue-gray",
    "walls_interior_house_01_20":"Sage green",
    "walls_interior_house_01_36":"Tan stripes",
    "walls_interior_bathroom_01_0":"Bath tile",
}
# The low sheet has no link to the parent wall. These are verified matches
# between the west and north textures, not an offset into the full wall sheet.
_LOW = {
    "01_0":0, "01_4":4, "01_16":24, "01_52":28, "02_16":48, "02_36":52,
    "02_48":72, "02_52":76, "02_64":96, "02_84":100, "02_96":120,
}
_SIDES = {"West":"West", "North":"North", "NorthWest":"Corner", "SouthEast":"End"}
_STATES = {"OpenTileOffset":"Open", "SmashedTileOffset":"Smashed", "GlassRemovedOffset":"Cleared"}


def _role(field):
    return re.sub(r"(?<=[a-z])(?=[A-Z0-9])|(?<=[A-Z])(?=[0-9])"," ",field)


def _wall_role(field, tile, trim):
    if field in _SIDES:
        return ("Wall trim" if trim else "Walls & corners", _SIDES[field])
    side="W" if field.startswith("West") else "N"
    if "Door" in field:
        return ("Door trim" if trim else "Doorways", side+" door")
    if "Window" in field:
        if tile.startswith(_HOUSE+"03_"):
            return "Arches",side+" arch"
        if tile.startswith(_HOUSE+"04_"):
            return "Wide windows",side+(" left" if field.endswith("17") else " right")
        if m:=re.search(r"\d+$",field):
            return "Window shapes",side+" · "+m[0]
        return "Window trim" if trim else "Window openings",side+" window"
    return "Details",_role(field)


def _roof_role(key):
    group="Gables"
    if "30" in key:
        group="30° gables"
    elif "Shallow" in key:
        group="Shallow gables"
    label=key.removeprefix("Cap").replace("Shallow","").replace("30","")
    label=label.replace("TwoPt5","2½").replace("OnePt5","1½").replace("Pt5","½")
    return group,_role(label)


def _buildings(catalog, valid):
    categories={r["name"]:r.get("entry",[]) for r in _read(CONFIG/"BuildingTiles.txt")["category"]}
    def props(tile):
        sheet,slot=tile.rsplit("_",1)
        return catalog[sheet]["props"].get(slot,{})

    def new(kind,title,tags,parts):
        return dict(kind=kind,name=title,tags=tags,pieces=[[tile,*role] for tile,role in parts.items()])

    # BuildingEd lists the same style in several palettes. Only combine
    # entries sharing both straight walls. Individual trims, openings and
    # gables can legitimately participate in several different sets.
    walls=defaultdict(dict)
    for category in ("exterior_walls","interior_walls","exterior_wall_trim","interior_wall_trim"):
        trim=category.endswith("trim")
        for entry in categories.get(category,[]):
            west,north=(_tile(entry.get(k,"")) for k in ("West","North"))
            if west not in valid or north not in valid or west==_HOUSE+"01_36":
                continue
            parts=walls[trim,west,north]
            for field,value in entry.items():
                tile=_tile(value)
                if tile in valid:
                    parts.setdefault(tile,_wall_role(field,tile,trim))

    for entry in categories.get("roof_caps",[]):
        west,north=(_tile(entry.get(k,"")) for k in ("CapGapE3","CapGapS3"))
        parts=walls.get((False,west,north))
        linked=parts is not None
        if not linked:
            parts={}
        for field,value in entry.items():
            tile=_tile(value)
            if tile in valid:
                parts.setdefault(tile,_roof_role(field))
        if parts and not linked:
            yield new("roof","Roof caps","roof gable",parts)

    for (trim,west,north),parts in walls.items():
        sheet,slot=west.rsplit("_",1)
        key=west.removeprefix(_HOUSE)
        material=props(west).get("MaterialType","")
        label=catalog[sheet]["label"]
        name=_FINISH.get(key,f"{label} · {slot}")
        if key in _LOW:
            for offset,roles in ((0,("W short","N short","Corner","End")),
                                 (8,("W half","N half","Corner","End")),
                                 (16,("W slope","N slope","W slope","N slope"))):
                for i,role in enumerate(roles):
                    tile=_HOUSE+"low_01_"+str(_LOW[key]+offset+i)
                    if tile in valid:
                        parts[tile]=("Low walls & fences",role)
        if key=="01_4":
            for i,role in enumerate(_SIDES.values()):
                tile=_HOUSE+"01_"+str(36+i)
                if tile in valid:
                    parts[tile]=("Low walls & fences",role)
        tags="wall trim detailing" if trim else "wall"
        if sheet.startswith("walls_exterior") or sheet.startswith("walls_commercial"):
            tags+=" exterior facade"
        if "siding" in name:
            tags+=" wood clapboard"
        yield new("trim" if trim else "wall",name,tags+" "+material,parts)

    # Individual objects, including frames and operating states. Keep the
    # two halves of stock double doors together even when listed separately.
    for category in ("doors","door_frames","windows","shutters","curtains","stairs",
                     "grime_floor","grime_wall","roof_slopes","roof_tops"):
        for entry in categories.get(category,[]):
            parts={}
            group=category.replace("_"," ").capitalize()
            for field,value in entry.items():
                tile=_tile(value)
                if tile not in valid:
                    continue
                sheet,slot=tile.rsplit("_",1)
                slot=int(slot)
                if sheet=="fixtures_doors_frames_01" and 24<=slot<40:
                    continue  # Both halves and both edges are indexed below.
                if sheet=="fixtures_doors_02" and 40<=slot<64:
                    for i in range(8):
                        pair=sheet+"_"+str(slot-slot%8+i)
                        if pair in valid:
                            parts[pair]=("Open artwork" if i%4>=2 else "Double doors",
                                         ("W" if i%2==0 else "N")+" part "+str(i//4+1))
                    continue
                label=_role(field)
                section=group
                if category=="doors":
                    section="Open artwork" if "Open" in field else "Doors"
                    label=field.replace("Open","")
                if category=="roof_slopes":
                    section="Shallow slopes" if "Shallow" in field else "30° slopes" if "30" in field else group
                parts.setdefault(tile,(section,label))
                if category=="windows":
                    for key,state in _STATES.items():
                        offset=props(tile).get(key,"")
                        if offset.lstrip("-").isdecimal():
                            target=sheet+"_"+str(slot+int(offset))
                            if target in valid:
                                parts.setdefault(target,("Window states",field[0]+" "+state))
            if len(parts)>1:
                first=next(iter(parts))
                p=props(first)
                title=p.get("GroupName") or group
                yield new(category,title,group,parts)

    for slot in range(24,40,4):
        pieces={f"fixtures_doors_frames_01_{slot+i}":("Double frames",role)
                for i,role in enumerate(("W part 2","W part 1","N part 1","N part 2"))
                if f"fixtures_doors_frames_01_{slot+i}" in valid}
        if pieces:
            yield new("door_frames","Double frames","double door frame",pieces)


def _counter_finishes(groups):
    # BuildingEd separates upper cupboards and base counters. Keep those
    # assemblies intact and offer a secondary set for a shared finish.
    finishes=defaultdict(dict)
    for group in groups:
        if group["kind"]!="furniture":
            continue
        match=re.fullmatch(r"(.+?)( Floating)?(?: Corner)? Counter",group["name"])
        if not match or not all(t.startswith("fixtures_counters_01_") for t,_,_ in group["pieces"]):
            continue
        section="Cupboards" if match[2] else "Base counters"
        for tile,part,role in group["pieces"]:
            finishes[match[1]][tile]=(section,role+(" corner" if part=="Corners" else ""))
    for finish,tiles in finishes.items():
        if len({section for section,_ in tiles.values()})>1:
            yield dict(kind="finish",name=finish+" kitchen",tags="counter cupboard cabinet",
                       pieces=[[k,*v] for k,v in tiles.items()])


def _surface_groups(catalog):
    for name,meta in catalog.items():
        if not name.startswith(("roofs_","blends_","floors_")):
            continue
        families=defaultdict(list)
        floors=defaultdict(list)
        for index in meta["tiles"]:
            p=meta["props"].get(str(index),{})
            if name.startswith("roofs_"):
                key=p.get("RoofGroup")
                section="Roof finish"
            else:
                key=p.get("FloorMaterial")
                section="Floor material"
                material=p.get("FootstepMaterial")
                label=p.get("CustomName","")
                if material and label and label!="CustomName":
                    pattern="Striped carpet" if label.endswith("Striped Carpet") else material
                    floors[pattern].append([f"{name}_{index}","Alternatives",label])
            if key:
                families[key].append([f"{name}_{index}",section,str(index)])
        for pattern,alternatives in floors.items():
            if len(alternatives)>1:
                yield dict(kind="floor",name=pattern+" finishes",tags="floor",pieces=alternatives)
        for key,parts in families.items():
            if len(parts)>1:
                yield dict(kind="surface",name=section+" · "+key,tags=section,pieces=parts)


def build(catalog):
    """Return the local set index without embedding sprite art in any map."""
    valid={f"{name}_{i}" for name,meta in catalog.items() for i in meta["tiles"]}
    seen=set()
    result=[]
    for source in (_buildings(catalog,valid),objects(catalog),_surface_groups(catalog)):
        for group in source:
            ids=frozenset(tile for tile,_,_ in group["pieces"])
            if len(ids)>1 and ids not in seen:
                seen.add(ids)
                result.append(group)
    result.extend(list(_counter_finishes(result)))
    return {"groups":result,"overlays":overlays(catalog),"damage":damage(catalog)}
