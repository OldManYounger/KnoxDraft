# SPDX-License-Identifier: MPL-2.0
"""Editable one-cell test scene. Coordinates are local to the cell unless noted."""
import csv
import io
import json
import os
from pathlib import Path
import random
import xml.etree.ElementTree as ET

from PIL import Image

ROOT = Path(__file__).resolve().parent
from mapper_paths import SHEETS as TILES_2X
SHEETS = TILES_2X / "Tiles2x.pack"
SPEC = ROOT / "test-projects" / "alder-rest.json"
GRASS = [f"blends_natural_01_{i}" for i in (32, 37, 38, 39)]
ROAD = [f"blends_street_01_{i}" for i in (80, 85, 86, 87)]


def rectangle(x, y, w, h):
    for ix in range(x, x+w):
        for iy in range(y, y+h):
            yield ix, iy


class Scene:
    def __init__(self, variant, path=SPEC):
        self.spec = s = json.loads(path.read_text(encoding="utf-8"))
        self.variant = variant
        self.cx, self.cy = s["cell"]
        self.x0, self.y0 = self.cx*256, self.cy*256
        self.room = s["room"]
        self.house = x, y, w, h = s["house"]
        self.door = dx, dy = x + s["doorOffset"], y+h
        self.parking = s["parking"]
        self.road_y, self.road_width = s["road"]
        self.spawn = tuple(s["variants"][variant]["spawn"])
        self.marker = tuple(s["marker"])
        self.marker_tile = s["variants"][variant]["markerTile"]
        self.layers = {key: {} for key in ("0_Floor","0_Walls","0_Frames","0_Doors",
                                         "0_Windows","0_Furniture","1_Floor","1_Roof")}
        self.flags = {}
        self.heat = {(a,b): 12 if min(a,b,31-a,31-b)<2 else 0
                     for a,b in rectangle(0,0,32,32)}
        self.interior = set(rectangle(*self.house))
        if self.spawn not in self.interior or self.marker not in self.interior:
            raise ValueError("Spawn and marker must be inside the house")
        if not 0 < s["doorOffset"] < w or dy >= self.road_y:
            raise ValueError("Door or path outside lot")
        for pos in self.interior:
            self.layers["0_Floor"][pos] = "floors_interior_tilesandwood_01_45"
            self.layers["1_Floor"][pos] = "ceilings_01_0"
            self.layers["1_Roof"][pos] = "roofs_03_55"
            self.flags[pos] = 16
        self.layers["0_Floor"][self.marker] = self.marker_tile
        for pos in rectangle(dx,dy,1,self.road_y-dy):
            self.layers["0_Floor"][pos] = "floors_exterior_tilesandstone_01_0"
        for pos in rectangle(*self.parking):
            self.layers["0_Floor"][pos] = ROAD[(pos[0]+pos[1])%4]

        def wall(pos, index, flags):
            self.layers["0_Walls"][pos] = f"walls_exterior_house_01_{index}"
            self.flags[pos] = self.flags.get(pos, 0) | flags

        for ix in range(x,x+w):
            wall((ix,y),17,2)
            wall((ix,dy),17,2)
        for iy in range(y,dy):
            wall((x,iy),16,4)
            wall((x+w,iy),16,4)
        wall((x,y),18,6)
        wall((x+w,dy),19,0)
        for pos, north in [((x+2,y),1),((x+w-2,y),1),((x,y+2),0),
                           ((x+w,y+4),0),((x+2,dy),1)]:
            wall(pos,24+north,2 if north else 4)
            self.layers["0_Windows"][pos] = f"fixtures_windows_01_{56+north}"
        wall(self.door,27,2)
        self.layers["0_Frames"][self.door] = "fixtures_doors_frames_01_7"
        self.layers["0_Doors"][self.door] = "fixtures_doors_02_5"
        for a,b,tile in s["furniture"]:
            pos = x+a,y+b
            if pos == self.spawn or pos not in self.interior:
                raise ValueError("Blocked spawn or misplaced furniture")
            self.layers["0_Furniture"][pos] = tile
            self.flags[pos] |= 1

    def stacks(self):
        rng = random.Random(self.spec["seed"])
        stacks = {}
        for x,y in rectangle(0,0,256,256):
            road = self.road_y <= y < self.road_y+self.road_width
            stacks[x,y,0] = [rng.choice(ROAD if road else GRASS)]
        for layer, items in self.layers.items():
            z = int(layer[0])
            for (x,y), tile in items.items():
                if not (0 <= x < 256 and 0 <= y < 256):
                    raise ValueError("Tile outside cell")
                if layer.endswith("_Floor"):
                    stacks[x,y,z] = [tile]
                else:
                    stacks[x,y,z].append(tile)
        return stacks

    def probe(self):
        fx,fy = next(iter(self.layers["0_Furniture"]))
        return dict(id=self.spec["id"],map=self.spec["map"],room=self.room,
                    x=self.x0+self.spawn[0], y=self.y0+self.spawn[1], z=0,
                    markerX=self.x0+self.marker[0], markerY=self.y0+self.marker[1],
                    markerTile=self.marker_tile, doorX=self.x0+self.door[0],
                    doorY=self.y0+self.door[1], furnitureX=self.x0+fx,furnitureY=self.y0+fy,
                    furnitureTile=self.layers["0_Furniture"][fx,fy],
                    vehicleX=self.x0+self.parking[0]+1, vehicleY=self.y0+self.parking[1]+1)

    def write_lot(self, path):
        """Produce a TileZed TMX lot. Isometric upper layers use a 3-tile offset."""
        x,y,w,h = self.house
        # Pad the NW side. WorldEd translates a standard isometric lot +3 per floor.
        width = max(self.parking[0]+self.parking[2]-x,w+4)+3
        height = self.road_y-y+3
        doc = ET.Element("map", version="1.0", orientation="isometric", tilewidth="128",
                         tileheight="64", width=str(width), height=str(height))
        palette = sorted({t for layer in self.layers.values() for t in layer.values()})
        starts = {}
        gid = 1
        for name in sorted({t.rsplit("_",1)[0] for t in palette}):
            sheet = SHEETS / (name+".png")
            with Image.open(sheet) as png:
                sw, sh = png.size
                if sw!=1024 or sh%256:
                    raise ValueError(f"Unsupported tile sheet dimensions {sheet}")
                for tile in palette:
                    base, n = tile.rsplit("_",1)
                    if base==name:
                        a,b = int(n)%8*128, int(n)//8*256
                        if not png.crop((a,b,a+128,b+256)).getbbox():
                            raise ValueError(f"Empty tile {tile}")
            starts[name] = gid
            group = ET.SubElement(doc,"tileset",firstgid=str(gid),name=name,
                                  tilewidth="128", tileheight="256")
            ET.SubElement(group,"image",source=os.path.relpath(sheet,path.parent).replace("\\","/"),
                          width=str(sw),height=str(sh))
            gid += (sw//128)*(sh//256)
        for layer, items in self.layers.items():
            tag = ET.SubElement(doc,"layer",name=layer,width=str(width),height=str(height))
            matrix = [[0]*width for _ in range(height)]
            shift = 3 - int(layer[0])*3
            for (ix,iy),tile in items.items():
                name, num = tile.rsplit("_",1)
                matrix[iy-y+shift][ix-x+shift] = starts[name]+int(num)
            data = io.StringIO()
            csv.writer(data,lineterminator=",\n").writerows(matrix)
            ET.SubElement(tag,"data",encoding="csv").text = "\n"+data.getvalue().rstrip(",\n")+"\n"
        rooms = ET.SubElement(doc,"objectgroup",name="0_RoomDefs",width=str(width),height=str(height))
        ET.SubElement(rooms,"object",name=self.room,x="192",y="192",width=str(64*w),height=str(64*h))
        ET.indent(doc)
        ET.ElementTree(doc).write(path,encoding="utf-8",xml_declaration=True)
