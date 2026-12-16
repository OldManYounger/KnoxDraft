# SPDX-License-Identifier: MPL-2.0
"""Bounded gameplay objects, optional map layers and Workshop publication metadata."""
from pathlib import Path
import re
import shutil
import xml.etree.ElementTree as ET

from PIL import Image

from atlas import ID, inventory
from editor_model import ensure, ints
from vanilla import GAME, SOURCE, coordinates

BIOMES={0:"Water",59:"Shore",64:"ForagingNav",79:"Lake",96:"DeepForest",102:"TrailerPark",
        115:"TownZone",128:"Farm",141:"FarmLand",153:"PHForest",179:"PRForest",192:"FarmMixForest",
        204:"FarmForest",217:"BirchForest",230:"BirchMixForest",243:"OrganicForest",254:"Dirt",255:"Primary forest"}
# Property values the installed ISMapDefinitions style actually distinguishes.
MAP_TAGS = {
    "building": ("building","yes"), "primary": ("highway","primary"),
    "service": ("highway","service"), "water": ("water","river"), "forest": ("natural","forest"),
    **{k:("building",k) for k in ("Residential","RetailAndCommercial","Industrial",
                                 "CommunityServices","RestaurantsAndEntertainment","Hospitality","Medical")},
    "secondary": ("highway","secondary"), "tertiary": ("highway","tertiary"),
    "trail": ("highway","trail"), "rail": ("railway","rail")
}
PROFESSIONS = tuple(("unemployed chef constructionworker doctor fireofficer nurse parkranger policeofficer "
                     "repairman securityguard burglar burgerflipper carpenter electrician engineer farmer "
                     "fisherman fitnessInstructor lumberjack mechanics metalworker rancher smither tailor veteran").split())
NAMED_ZONES = ("ZombiesType","LootZone","ZoneStory","Region","BuildingName")
OPTIONS={
    "basement":("N","W"),
    "parking":("N","E","S","W","auto"),
    "zone":("TownZone","TrailerPark","Nav","Vegitation","Forest","DeepForest","Farm","FarmLand","ForagingNav",*NAMED_ZONES),
    "biome":tuple(map(str,BIOMES)),
    "map":tuple(MAP_TAGS),
    "road":("primary","secondary","tertiary","trail","service"),
    "spawn":PROFESSIONS,
    "street":None,
}
EXTRA = {"parking":{"vehicle"}, "street":{"axis","width"}, "zone":{"name","z"}, "spawn":{"z"},
         "basement":{"stairX","stairY","access"}}


def zone_options(data):
    from basements import options as basement_options
    from reference_zones import schema
    result = dict(options=OPTIONS,biomes=BIOMES,schema=schema(),basements=basement_options())
    if data.get("vehicles"):
        from vehicle_zones import catalog
        deps = data.get("dependencies",[])
        check_features({"dependencies":deps,"id":""})
        result["vehicles"] = catalog(dependencies=tuple(deps))
    return result


def check_zone_edit(data):
    # Check a small prospective edit before creating its undo transaction.
    # Save and export independently check the complete project.
    for k,lo,hi in (("origin",0,999),("size",1,4)):
        ensure(ints(data.get(k),2) and all(lo<=v<=hi for v in data[k]),"Invalid map bounds.")
    doc = dict(origin=data["origin"],size=data["size"],gameplay=data.get("gameplay",[]),id="")
    if data.get("native"):
        doc["vanilla"] = {}
    check_features(doc)
    if "editedZones" in data:
        from reference_zones import resolve
        resolve({**doc,"removedZones":data.get("removedZones",[]),"editedZones":data["editedZones"]})


def check_features(doc):
    entries=doc.get("gameplay",[])
    ensure(isinstance(entries,list) and len(entries)<=10000,"Invalid gameplay annotations")
    for entry in entries:
        required={"kind","box","value"}
        ensure(isinstance(entry,dict) and required<=entry.keys(),"Invalid gameplay fields")
        k,v,box=entry["kind"],entry["value"],entry["box"]
        ensure(isinstance(k,str) and k in OPTIONS and isinstance(v,str) and ints(box,4),"Unknown gameplay object")
        ensure(entry.keys()<=required|EXTRA.get(k,set()),"Invalid gameplay properties")
        x,y,w,h=box
        ensure(0<=x<x+w<=doc["size"][0]*256 and 0<=y<y+h<=doc["size"][1]*256,"Gameplay region outside map")
        ensure(re.fullmatch(r"[A-Za-z0-9][A-Za-z0-9 .,'()\-]{0,79}",v) and
               (OPTIONS[k] is None or v in OPTIONS[k]),"Invalid "+k+" value")
        z=entry.get("z",0)
        ensure(type(z) is int and z in (range(-32,32) if "vanilla" in doc else range(-2,8)),"Invalid zone floor.")
        if k=="basement":
            from basements import check_site
            check_site(entry)
        elif k=="parking":
            from vehicle_zones import validate
            validate(entry)
        elif k=="street":
            ensure(entry.get("axis","auto") in ("auto","x","y"),"Invalid street axis.")
            width=entry.get("width",1)
            ensure(type(width) is int and 1<=width<=1024,"Invalid street width.")
        elif k=="zone" and v in NAMED_ZONES:
            from reference_zones import schema
            names=schema()[v]["names"]
            name=entry.get("name","")
            ensure(isinstance(name,str) and re.fullmatch(r"[A-Za-z0-9][A-Za-z0-9 .,'()_&\-]{0,79}",name)
                   and (not names or name in names),"Choose a valid "+v+" name.")
        elif k=="zone":
            ensure(not z and "name" not in entry,"This zone has no name and belongs on floor 0.")
        elif k=="spawn":
            ensure((w,h)==(1,1),"A spawn is a single tile.")
    req=doc.get("dependencies",[])
    ensure(isinstance(req,list) and len(req)<=100 and all(isinstance(i,str) and ID.fullmatch(i)
           and i.strip(" .")==i and i!=doc["id"] for i in req) and len(set(req))==len(req),"Invalid mod requirements")
    pub=doc.get("publication",{})
    ensure(isinstance(pub,dict) and pub.keys()<={"author","description"} and
           all(isinstance(v,str) and len(v)<=400 and not re.search(r"[\x00-\x1f\x7f-\x9f\u2028\u2029\ud800-\udfff]",v)
               for v in pub.values()),
           "Invalid publication metadata")


def validate_features(doc,catalog,issue):
    required=set(doc.get("dependencies",[]))
    if required:
        data=inventory()[0]
        mods=data["mods"]
        for ident in sorted(required):
            if ident in data.get("duplicates", {}):
                items=", ".join(data["duplicates"][ident])
                issue("error",f"Duplicate mod ID {ident} in Workshop items {items}. Keep one provider and restart the editor.")
                continue
            if ident not in mods:
                issue("error","Required Build 42 mod is missing locally: "+ident)
            else:
                issue("warning",f"Workshop item {mods[ident]['item']} supplies {ident}.")
                for parent in mods[ident]["requires"]:
                    if parent not in required:
                        issue("error",f"{ident} also requires {parent}. Include it in the mod list.")
        issue("warning","External requirements must be enabled in game. Isolated play is limited to standalone projects.")
    if any(row.get("vehicle",{}).get("custom") for row in doc.get("gameplay",[])):
        from vehicle_zones import warnings
        for message in warnings(doc):
            issue("warning",message)
    for row in doc.get("gameplay",[]):
        if row["kind"]!="spawn":
            continue
        x,y,_,_=row["box"]
        coord=f"{x},{y}"
        z=row.get("z",0)
        if (z==0 and coord in doc.get("voids",{})) or (z!=0 and coord not in doc["layers"].get(f"{z}_Floor",{})):
            issue("error","Secondary spawn has no floor.",[x,y,z])
        for layer,points in doc["layers"].items():
            if not layer.startswith(f"{z}_") or coord not in points:
                continue
            if layer=="0_Vegetation" and coord in doc.get("proceduralTrees",{}):
                issue("error","Secondary spawn is obstructed by a procedural tree.",[x,y,z])
                continue
            sheet,idx=points[coord].rsplit("_",1)
            p=catalog.get(sheet,{}).get("props",{}).get(idx,{})
            if any(k in p for k in ("water","tree","solid","solidtrans")):
                issue("error","Secondary spawn is obstructed.",[x,y,z])


def map_shapes(doc):
    for entry in doc.get("gameplay",[]):
        k,v=entry["kind"],entry["value"]
        if k=="parking":
            yield entry["box"],"highway","service"
        if k in ("road","map"):
            yield entry["box"],*MAP_TAGS[v]



# B42 can substitute entirely different plants in authored tile stacks.
# Track only changed natural foliage, including clearings on native imports.
# This keeps old .zmap files usable and needs no separate paint history.
_PLANT = re.compile(
    r"(?:e_[a-z]+_1_[0-3]|f_bushes_1_\d+|d_plants_1_\d+|"
    r"vegetation_foliage_01_[0-5]|blends_grassoverlays_01_\d+|"
    r"(?:jumbo_tree|vegetation_trees)_\d+_\d+|e_[a-z]+JUMBO(?:XL|XXL)?_\d+_\d+)"
)


def foliage_masks(doc,original=None):
    """Build local 256-square edit masks while the verified baseline is in memory."""
    masks={}
    procedural=doc.get("proceduralTrees",{})
    before=original["layers"] if original else {}
    after=doc["layers"]
    for layer in before.keys()|after.keys():
        if layer not in ("0_Vegetation","0_FloorOverlay") and not layer.startswith("0_Stack"):
            continue
        old,new=before.get(layer,{}),after.get(layer,{})
        for pos in old.keys()|new.keys():
            a,b=old.get(pos),new.get(pos)
            if a==b or pos in procedural or not (_PLANT.fullmatch(a or "") or _PLANT.fullmatch(b or "")):
                continue
            x,y=map(int,pos.split(","))
            cell=x//256,y//256
            if cell not in masks:
                masks[cell]=Image.new("1",(256,256))
            masks[cell].putpixel((x%256,y%256),1)
    return masks


def _biomes(doc,dest,entries,foliage):
    derived=False
    sx,sy=doc["origin"]
    # Keep generation separate from the mask of fixed plants and clearings.
    # An existing native marker can change biome without any lotpack edit.
    procedural={}
    for pos,red in doc.get("proceduralTrees",{}).items():
        i,j=map(int,pos.split(","))
        cell=i//256,j//256
        if cell not in procedural:
            procedural[cell]=Image.new("L",(256,256))
        procedural[cell].putpixel((i%256,j%256),red)
    for x,y in coordinates(doc["origin"],doc["size"]):
        name=f"biomemap_{x}_{y}.png"
        base=SOURCE/"maps"/name
        boxes=[]
        for row in entries:
            a,b,w,h=row["box"]
            a-=(x-sx)*256
            b-=(y-sy)*256
            if a<256 and b<256 and a+w>0 and b+h>0:
                boxes.append((int(row["value"]), (max(a,0),max(b,0),min(a+w,256),min(b+h,256))))
        mask=foliage.get((x-sx,y-sy))
        trees=procedural.get((x-sx,y-sy))
        if not boxes and mask is None and trees is None:
            continue
        if base.is_file():
            derived=True
            with Image.open(base) as src:
                image=src.convert("RGB")
        else:
            image=Image.new("RGB",(256,256),(254,254,254))
        for n,box in boxes:
            image.paste((n,n,n),box)
        if mask is not None or trees is not None:
            # WorldGen reads red. Stock value 64 leaves the native lot plants
            # in place. The green foraging channel and blue stay intact.
            red,green,blue=image.split()
            if mask is not None:
                red.paste(64,(0,0,256,256),mask)
            if trees is not None:
                red.paste(trees,mask=trees.point(lambda n:255 if n else 0))
            image=Image.merge("RGB",(red,green,blue))
        (dest/"maps").mkdir(exist_ok=True)
        image.save(dest/"maps"/name)
    return derived


def write_features(doc,dest,objects,spawn,foliage=None):
    ox,oy=[k*256 for k in doc["origin"]]
    spawns={"unemployed":[spawn]}
    streets=ET.Element("streets",version="1")
    biomes=[]
    for f in doc.get("gameplay",[]):
        x,y,w,h=f["box"]
        x+=ox
        y+=oy
        k,v=f["kind"],f["value"]
        if k=="parking":
            from vehicle_zones import parking_lua
            objects.append(parking_lua(f,x,y,doc["id"]))
        elif k in ("zone","road"):
            objects.append('    { name = "%s", type = "%s", x = %d, y = %d, z = %d, width = %d, height = %d },'%(
                f.get("name",""),"Nav" if k=="road" else v,x,y,f.get("z",0),w,h))
        elif k=="spawn":
            spawns.setdefault(v,[]).append((x,y,f.get("z",0)))
        elif k=="street":
            axis=f.get("axis","auto")
            across=axis=="x" or (axis=="auto" and w>=h)
            points=ET.SubElement(ET.SubElement(streets,"street",name=v,width=str(f.get("width",h if across else w))),"points")
            for t in (0,1):
                a,b=(x+t*w,y+h/2) if across else (x+w/2,y+t*h)
                ET.SubElement(points,"point",x=str(float(a)),y=str(float(b)))
        elif k=="biome":
            biomes.append(f)
    if len(streets):
        ET.indent(streets)
        ET.ElementTree(streets).write(dest/"streets.xml",encoding="utf-8")
    derived = _biomes(doc,dest,biomes,foliage or {}) if biomes or foliage or doc.get("proceduralTrees") else False
    if len(spawns)>1 or len(spawns["unemployed"])>1:
        groups=[]
        for profession,locations in spawns.items():
            rows=", ".join("{ posX = %d, posY = %d, posZ = %d }"%p for p in locations)
            groups.append(profession+" = { "+rows+" }")
        (dest/"spawnpoints.lua").write_text("function SpawnPoints()\n    return { "+", ".join(groups)+" }\nend\n",encoding="utf-8")
    return derived
