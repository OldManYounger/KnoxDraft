# SPDX-License-Identifier: MPL-2.0
"""Build, inspect and stage the Alder Rest B42 fixture. Never writes to live mods."""
import argparse
import hashlib
import json
from pathlib import Path
import shutil
import tempfile
import xml.etree.ElementTree as ET

from PIL import Image, ImageDraw, ImageFont

from alder import ROOT, Scene, GRASS, ROAD
from cell_reader import read_cell
from reference import worlded
from worldmap_binary import write_binary

from mapper_paths import GAME


def require(condition, detail):
    if not condition:
        raise ValueError(detail)


def verify(scene, path):
    """Verify actual game files independently of the WorldEd process exit code."""
    c = read_cell(path, scene.cx, scene.cy)
    require(c.min_z == 0 and c.max_z == 1, "Unexpected floors")
    require(len(c.rooms)==1 and c.rooms[0].name == scene.room and
            c.rooms[0].rects == [tuple(scene.house)] and c.rooms[0].z == 0 and
            c.buildings == [[0]], "Unexpected building or room geometry")
    require(c.heat == scene.heat, "Wrong zombie heat samples")
    require(all(v == scene.flags.get(p,0) for p,v in c.flags.items()), "Wrong collision flags")
    expected = scene.stacks()
    require(expected.keys() == c.tiles.keys(), "Gaps in terrain or misaligned roof")
    for pos, stack in expected.items():
        actual = c.tiles[pos]
        # WorldEd randomizes equivalent terrain sprites and blends road edges.
        if stack[0] in GRASS + ROAD:
            family = GRASS if stack[0] in GRASS else ROAD
            require(actual[0] in family and all(t in actual for t in stack[1:]), f"Terrain or wall {pos}")
        else:
            require(stack == actual, f"Expected {stack} at {pos}, got {actual}")
    return dict(squares=len(c.tiles), tiles=len(c.palette), roof=len(scene.interior),
                rooms=len(c.rooms), buildings=len(c.buildings), heatSamples=len(c.heat),
                collisionChecks=len(c.flags))


def worldmap(scene, path):
    # Worldmap vectors use 300-square cells even with 256-square terrain.
    root = ET.Element("world", version="1.0")
    cells = {}
    def shape(x, y, w, h, key, value):
        ax, ay = scene.x0+x, scene.y0+y
        for cx in range(ax//300,(ax+w-1)//300+1):
            for cy in range(ay//300,(ay+h-1)//300+1):
                if (cx,cy) not in cells:
                    cells[cx,cy] = ET.SubElement(root,"cell",x=str(cx),y=str(cy))
                feature = ET.SubElement(cells[cx,cy],"feature")
                points = ET.SubElement(ET.SubElement(feature,"geometry",type="Polygon"),"coordinates")
                lx, ly = max(0,ax-cx*300), max(0,ay-cy*300)
                rx, ry = min(300,ax+w-cx*300), min(300,ay+h-cy*300)
                for ix,iy in [(lx,ly),(rx,ly),(rx,ry),(lx,ry)]:
                    ET.SubElement(points,"point",x=str(ix),y=str(iy))
                ET.SubElement(ET.SubElement(feature,"properties"),"property",name=key,value=value)
    shape(0,scene.road_y,256,scene.road_width,"highway","primary")
    shape(*scene.parking,"highway","service")
    shape(*scene.house,"building","yes")
    ET.indent(root)
    ET.ElementTree(root).write(path,encoding="utf-8",xml_declaration=True)


def preview(path, scene):
    """Draw an original road-sign icon. No game artwork is packaged."""
    image = Image.new("RGB",(256,256),"#15352f")
    d = ImageDraw.Draw(image)
    cream, gold = "#fff2d5", "#efa855"
    d.rounded_rectangle((7,7,248,248),13,outline=cream,width=3)
    d.ellipse((107,37,174,104),fill=gold)
    for x,y in [(48,103),(74,82),(195,95),(211,115)]:
        d.polygon([(x,y-32),(x-19,y+9),(x+19,y+9)],fill="#83b090")
        d.rectangle((x-2,y+9,x+2,134),fill="#83b090")
    d.polygon([(72,100),(125,66),(178,100),(178,139),(72,139)],fill="#15352f")
    d.line([(65,103),(125,63),(184,103)],fill=cream,width=6)
    d.rectangle((78,100,172,139),fill=cream)
    d.rectangle((113,109,135,139),fill="#15352f")
    for x in (88,146):
        d.rectangle((x,108,x+13,121),fill="#15352f")
    d.line((29,139,227,139),fill=cream,width=3)
    for msg,y,size,color in [("ALDER REST",177,30,cream),(f"KENTUCKY   /   {scene.cx},{scene.cy}",213,16,gold)]:
        font = ImageFont.truetype("arialbd.ttf",size)
        d.text((128,y),msg,fill=color,font=font,anchor="mm")
    image.save(path)


def write(path, text):
    path.write_text(text+"\n", encoding="utf-8")


def package(scene, lots, folder):
    summary = verify(scene, lots)
    info = scene.spec
    probe = scene.probe()
    desc = f"A furnished one-room cabin with roadside parking. Test map replacing cell {scene.cx},{scene.cy}. Start a new save."
    local = folder / "local"
    mod = local / info["id"]
    data = mod / "common/media/maps" / info["map"]
    version = mod / "42"
    data.mkdir(parents=True)
    version.mkdir()
    preview(version / "poster.png", scene)
    shutil.copyfile(version/"poster.png",data/"thumb.png")
    write(version/"mod.info",f"name={info['name']}\nid={info['id']}\nversionMin=42.22.2\nposter=poster.png\ndescription={desc}")
    write(data/"map.info",f"title={info['map']}\nlots=Muldraugh, KY\nfixed2x=true\ndescription={desc}\nzoomX={probe['x']}\nzoomY={probe['y']}\nzoomS=15")
    write(data/"spawnpoints.lua", "function SpawnPoints()\n    return { unemployed = {{ posX = %d, posY = %d, posZ = 0 }} }\nend" % (probe["x"], probe["y"]))
    px,py,pw,ph = scene.parking
    write(data/"objects.lua",'objects = {\n'
          '    { name = "medium", type = "ParkingStall", x = %d, y = %d, z = 0, width = %d, height = %d, properties = { Direction = "N" } },\n'
          '    { name = "", type = "Nav", x = %d, y = %d, z = 0, width = 256, height = %d },\n}'
          % (scene.x0+px,scene.y0+py,pw,ph,scene.x0,scene.y0+scene.road_y,scene.road_width))
    worldmap(scene,data/"worldmap.xml")
    write_binary(scene,data/"worldmap.xml.bin")
    key = f"{scene.cx}_{scene.cy}"
    for name in (key+".lotheader","world_"+key+".lotpack","chunkdata_"+key+".bin"):
        shutil.copyfile(lots/name,data/name)
    write(local/"probe.json",json.dumps(probe,indent=2))

    item = folder/"Workshop"/"AlderRest"
    workshop_mod = item/"Contents/mods"/mod.name
    shutil.copytree(mod,workshop_mod)
    write(item/"workshop.txt",f"version=1\ntitle={info['name']}\ndescription={desc}\ntags=Build 42;Map\nvisibility=private")
    shutil.copyfile(version/"poster.png",item/"preview.png")
    with Image.open(item/"preview.png") as im:
        require(im.format=="PNG" and im.size==(256,256) and (item/"preview.png").stat().st_size <= 1000000, "Invalid preview")
        im.verify()
    def digests(d):
        return {p.relative_to(d).as_posix():hashlib.sha256(p.read_bytes()).hexdigest()
                for p in sorted(d.rglob("*")) if p.is_file()}
    hashes = digests(mod)
    require(hashes == digests(workshop_mod),"Staging mismatch")
    require(all(p.endswith((".png",".info",".lua",".xml",".lotheader",".lotpack",".bin")) for p in hashes),"Unexpected packaged file")
    write(folder/"checks.json",json.dumps(dict(variant=scene.variant,probe=probe,summary=summary,sha256=hashes),indent=2))
    print(json.dumps(summary))
    print("Local mod:",mod)
    print("Workshop:",item)
    return mod


def build(variant, game=GAME):
    scene = Scene(variant)
    dest = ROOT/"build"
    dest.mkdir(exist_ok=True)
    folder = Path(tempfile.mkdtemp(prefix=f"alder-{variant}-",dir=dest))
    print("Build:",folder,flush=True)
    worlded.configure(game)
    source = folder/"cabin.tmx"
    scene.write_lot(source)
    pzw = worlded.project(folder,source,game)
    worlded.compile_map(pzw,120)
    return package(scene,folder/"lots",folder)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--variant",choices=["a","b"],default="b")
    parser.add_argument("--game",type=Path,default=GAME)
    args = parser.parse_args()
    build(args.variant,args.game)
