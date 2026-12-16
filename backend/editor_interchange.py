# SPDX-License-Identifier: MPL-2.0
"""In-memory exchange of native B42 cell sources and BuildingEd tile stacks.

No path supplied in an upload is ever opened on disk. Tileset references in
TMX are resolved by name against the local mapping sheets, never by URI.
"""
from __future__ import annotations

import base64
from bisect import bisect_right
from collections import Counter, defaultdict
from functools import lru_cache
import io
import json
from pathlib import Path, PurePosixPath
import posixpath
import re
import stat
from struct import iter_unpack
import xml.etree.ElementTree as ET
import zipfile
import zlib

from PIL import Image
from editor_model import check, LAYERS as BASE_NAMES

from mapper_paths import SHEETS
NAMES = tuple(dict.fromkeys((*BASE_NAMES, *(f"Stack{i:02d}" for i in range(1,33)))))
LAYERS = tuple(f"{z}_{name}" for z in range(-32,32) for name in NAMES)
_LAYER_ORDER = {key:i for i,key in enumerate(LAYERS)}
OPTIONAL = ("vanilla","gameplay","dependencies","voids","publication","removedZones","editedZones")
DEFAULT_GROUND = "blends_natural_01_32"
# The three terrain colors used by the Milestone 0 reference.
TERRAIN = {(117,117,47): DEFAULT_GROUND, (100,100,100): "blends_street_01_80",
           (120,120,120): "blends_street_01_96"}
LIMIT = 64 * 1024 * 1024
MAX_XML = 16 * 1024 * 1024
MAX_TILES = 1_200_000
MAX_ROOMS = 10_000
MAX_WORK = 25_000_000


@lru_cache(maxsize=1)
def _sheets():
    # Exclude icons, particles and oversized jumbo-tree sprite formats.
    from atlas import _plain
    paths = sorted((path for folder in SHEETS.iterdir() if _plain(folder, folder=True)
                    for path in folder.glob("*.png") if _plain(path)),
                   key=lambda p: (p.parent.name != "Tiles2x.pack", p.name))
    return {p.stem: p for p in reversed(paths)}


@lru_cache(maxsize=1024)
def _sheet(name):
    # The B42 marker sheets are outside the standard 2x artwork packs.
    # WorldEd accepts their native grids directly, including 1x trees.
    special = {"jumbo_tree_01": SHEETS/"jumbo_tree_01.png",
               "vegetation_trees_01": SHEETS.parent/"vegetation_trees_01.png"}
    path = special.get(name) or _sheets().get(name)
    if path is None or not path.is_file() or path.resolve()!=path:
        raise ValueError(f"Missing mapping tilesheet {name!r}")
    with Image.open(path, formats=["PNG"]) as image:
        w, h = image.size
    if w != (512 if name=="vegetation_trees_01" else 1024) or h % (w//4):
        raise ValueError(f"Unsupported sheet dimensions for {name!r} ({w} × {h})")
    return path, w, h


def _xml(root):
    ET.indent(root)
    return ET.tostring(root, encoding="utf-8", xml_declaration=True)


def _csv(values, width):
    return "\n" + ",\n".join(",".join(map(str,values[i:i+width]))
                              for i in range(0,len(values),width)) + "\n"


def layer_keys(doc):
    """Only the occupied layer names, in draw order, plus the default ground."""
    keys = set(doc["layers"]) | {"0_Floor"}
    unknown = keys - _LAYER_ORDER.keys()
    if unknown:
        raise ValueError(f"Unsupported layer: {next(iter(unknown))}")
    return tuple(sorted(keys,key=_LAYER_ORDER.get))


def _cell_layers(project, cx, cy):
    x0, y0 = 256*cx, 256*cy
    layers = {"0_Floor": {}}
    for key in layer_keys(project):
        tiles = project["layers"].get(key,{})
        for coord, tile in tiles.items():
            x, y = map(int, coord.split(","))
            if x0 <= x < x0 + 256 and y0 <= y < y0 + 256:
                layers.setdefault(key,{})[(y-y0)*256+x-x0] = tile
    return layers


def cell_tmx(project: dict, cx: int, cy: int, *, local: bool = True) -> bytes:
    """Return a cell's TileZed v2 TMX. cx, cy are project-relative cell indices."""
    layers = _cell_layers(project,cx,cy)
    root = ET.Element("map",version="2.0",orientation="levelisometric", width="256",
                      height="256",tilewidth="128",tileheight="64")
    tiles = {project["ground"]}
    for items in layers.values():
        tiles.update(items.values())

    first = 1
    indices = {}
    by_sheet = defaultdict(list)
    for tile in sorted(tiles):
        name, n = tile.rsplit("_",1)
        by_sheet[name].append((tile,int(n)))
    for name, pairs in by_sheet.items():
        try:
            path, width, height = _sheet(name)
            count = 8*(height//(width//4))
            source = path.as_posix() if local else "Tiles/" + path.relative_to(SHEETS.parent).as_posix()
            if any(offset >= count for _,offset in pairs):
                raise ValueError(f"A sprite falls outside the mapping sheet {name!r}")
        except ValueError:
            # Some native B42 sprites have no mapping sheet. Reserve their
            # tile IDs in portable sources without inventing replacement art.
            if local or "vanilla" not in project:
                raise
            width, height = 1024, 256*(1+max(n for _,n in pairs)//8)
            count = 8*(height//256)
            source = "Tiles/2x/Unresolved/" + name + ".png"
        ts = ET.SubElement(root,"tileset",name=name,firstgid=str(first),
                           tilewidth=str(width//8),tileheight=str(width//4))
        ET.SubElement(ts,"image",source=source,width=str(width),height=str(height))
        for tile, offset in pairs:
            if not 0 <= offset < count:
                raise ValueError(f"{tile} falls outside its image")
            indices[tile] = first+offset
        first += count

    for key in sorted(layers,key=_LAYER_ORDER.get):
        level, name = key.split("_",1)
        layer = ET.SubElement(root,"layer",name=name,level=level,width="256",height="256")
        background = indices[project["ground"]] if key=="0_Floor" else 0
        data = [background]*65536
        for i, tile in layers[key].items():
            data[i] = indices[tile]
        if key=="0_Floor":
            for coord in project.get("voids",{}):
                x,y = map(int,coord.split(","))
                if x//256==cx and y//256==cy:
                    data[(y%256)*256+x%256] = 0
        ET.SubElement(layer,"data",encoding="csv").text = _csv(data,256)

    groups = {}
    for room in project["rooms"]:
        lx, ly = room["x"]-256*cx, room["y"]-256*cy
        ex, ey = min(256,lx+room["w"]), min(256,ly+room["h"])
        sx, sy = max(lx,0), max(ly,0)
        if ex<=sx or ey<=sy:
            continue
        level = str(room["z"])
        if level not in groups:
            groups[level] = ET.SubElement(root,"objectgroup",name="RoomDefs",
                                          level=level,width="256",height="256")
        obj = ET.SubElement(groups[level],"object",name=room["name"],x=str(128*sx),y=str(64*sy),
                            width=str(128*(ex-sx)),height=str(64*(ey-sy)))
        if not local and ("source" in room or "group" in room):
            props = ET.SubElement(obj, "properties")
            for field in ("source", "group"):
                if field in room:
                    ET.SubElement(props, "property", name="ZMRoom"+field.title(), value=room[field])
    return _xml(root)


def _building(project, room):
    """One BuildingEd user-tile footprint, preserving the east/south wall strip."""
    x0, y0, w, h = (room[k] for k in ("x","y","w","h"))
    root = ET.Element("building", version="4", width=str(w), height=str(h))
    for field in ("ExteriorWall", "ExteriorWallTrim", "Door", "DoorFrame", "Window",
                  "Curtains", "Shutters", "Stairs", "RoofCap", "RoofSlope", "RoofTop", "GrimeWall"):
        root.set(field, "0")
    properties = ET.SubElement(root,"properties")
    for key, value in (("ZMOrigin",",".join(map(str,project["origin"]))),
                       ("ZMSize",",".join(map(str,project["size"]))),
                       ("ZMOffset",f"{x0},{y0}"), ("ZMGround",project["ground"])):
        ET.SubElement(properties,"property",name=key,value=value)
    palette = ET.SubElement(root,"user_tiles")
    ET.SubElement(root,"used_tiles")
    ET.SubElement(root,"used_furniture")
    ET.SubElement(root,"room",Name=room["name"],InternalName=room["name"],Color="211 162 101",
                  InteriorWall="0",InteriorWallTrim="0",Floor="0",GrimeFloor="0",GrimeWall="0")
    ids = {}
    grids = {}
    for key in layer_keys(project):
        layer = project["layers"].get(key)
        if not layer:
            continue
        values = [0]*((w+1)*(h+1))
        for y in range(h+1):
            for x in range(w+1):
                tile = layer.get(f"{x0+x},{y0+y}")
                if not tile:
                    continue
                if tile not in ids:
                    ET.SubElement(palette,"tile",tile=tile)
                    ids[tile] = len(ids)+1
                values[y*(w+1)+x] = ids[tile]
        if any(values):
            grids[key] = values
    levels = [room["z"],*(int(k.split("_",1)[0]) for k in grids)]
    base = min(0,min(levels))
    if base:
        ET.SubElement(properties,"property",name="ZMBaseLevel",value=str(base))
    holes = []
    for pos in project.get("voids",{}):
        x,y = map(int,pos.split(","))
        if x0<=x<x0+w and y0<=y<y0+h:
            holes.append(str((y-y0)*w+x-x0))
    if holes:
        ET.SubElement(properties,"property",name="ZMHoles",value=",".join(holes))
    for z in range(base,max(levels)+1):
        floor = ET.SubElement(root,"floor")
        ET.SubElement(floor,"rooms").text = _csv([int(z==room["z"])]*(w*h),w)
        for key, values in grids.items():
            floor_number, label = key.split("_",1)
            if int(floor_number)==z:
                ET.SubElement(floor,"tiles",layer=label).text = _csv(values,w+1)
    return _xml(root)


def export_project(project: dict) -> bytes:
    """Bundle editable sources only. The archive never redistributes game artwork."""
    check(project)
    w,h = project["size"]
    if sum(len(points) for points in project["layers"].values()) > MAX_TILES:
        raise ValueError("More than 1.2 million explicit tiles. Save the native .zmap instead.")
    world = ET.Element("world",version="1.0",width=str(w),height=str(h),cellFormat="native-256")
    generate = ET.SubElement(world,"GenerateLots")
    ET.SubElement(generate,"worldOrigin",origin=",".join(map(str,project["origin"])))
    ET.SubElement(generate,"ZombieSpawnMap",path="zombies.bmp")
    ET.SubElement(generate,"numberOfThreads",count="1")
    heat = Image.new("RGB",(w*32,h*32))
    for coord, intensity in project["heat"].items():
        x,y = map(int,coord.split(","))
        heat.putpixel((x,y),(intensity,0,0))
    bmp = io.BytesIO()
    heat.save(bmp,format="BMP")
    meta = {key:project[key] for key in ("name","id","ground","rooms","spawn","parking","roads")}
    meta.update({key:project[key] for key in OPTIONAL if key in project})
    if "proceduralTrees" in project:
        meta["proceduralTrees"] = project["proceduralTrees"]
    # TMX stores a fully filled floor even where the editor has no explicit brush stroke.
    meta["explicitGround"] = [key for key,tile in project["layers"].get("0_Floor",{}).items()
                              if tile==project["ground"]]
    meta["zeroHeat"] = [key for key,v in project["heat"].items() if not v]
    meta["layerNames"] = list(project["layers"])
    out = io.BytesIO()
    total = work = fragments = 0
    with zipfile.ZipFile(out,"w",zipfile.ZIP_DEFLATED,compresslevel=4) as archive:
        def put(name,content):
            nonlocal total
            total += len(content)
            if total > LIMIT or len(content) > MAX_XML:
                raise ValueError("Interchange allows 64 MiB total and 16 MiB per file. Save the native .zmap instead.")
            archive.writestr(name, content)
        notes = []
        if project.get("proceduralTrees"):
            notes.append("Reimport the complete ZIP into KnoxDraft to export procedural tree biomes. "
                         "A TMX on its own stores only their marker tiles.")
        for cy in range(h):
            for cx in range(w):
                name = f"cell_{cx}_{cy}.tmx"
                ET.SubElement(world,"cell",x=str(cx),y=str(cy),map=name)
                content = cell_tmx(project,cx,cy,local=False)
                work += len(content)//4 + 65536*content.count(b"<layer ")
                fragments += content.count(b"<object ")
                if work > MAX_WORK or fragments > MAX_ROOMS:
                    raise ValueError("Too many cell layers or room fragments for interchange. Save the native .zmap instead.")
                if b"Tiles/2x/Unresolved/" in content:
                    notes.append(f"{name} contains native sprite IDs without local mapping art. Keep the original .zmap.")
                put(name,content)
        put("world.pzw",_xml(world))
        put("zombies.bmp",bmp.getvalue())
        put("KnoxDraft.json",json.dumps(meta,ensure_ascii=False).encode())
        area = 0
        for i, room in enumerate(project["rooms"],1):
            area += (room["w"]+1)*(room["h"]+1)
            if i>64 or area>65536 or max(room["w"],room["h"])>256:
                notes.append("Some standalone room TBX previews exceeded the building budget. All rooms stay in the TMX maps.")
                break
            put(f"buildings/room_{i:03}.tbx", _building(project,room))
        put("README.txt",("\n".join([
            "Open world.pzw in WorldEd. For the matching game art, configure your local Tiles path",
            "or place a local Tiles/ directory next to the extracted cell files.",
            "Choose local tile-definition and lots output directories before compiling.",
            "The TMX maps contain the actual tiles and room rectangles.",
            "Optional TBX files are independent room snapshots. Their edits do not update the map.",
            "KnoxDraft.json stores metadata including road, parking and spawn coordinates.",
            "Import this ZIP into KnoxDraft to restore the full project.",*notes])).encode())
    return out.getvalue()


def _parse(raw):
    if len(raw) > MAX_XML or b"\0" in raw or raw.count(b"<") > 120000:
        raise ValueError("Expected a UTF-8 XML document with at most 16 MiB and 120,000 tags.")
    text = raw.decode("utf-8-sig")
    if "<!DOCTYPE" in text or "<!ENTITY" in text:
        raise ValueError("DTD and entity declarations are unsupported.")
    return ET.fromstring(text)


def _source(filename, data):
    """Use an in-memory, case-insensitive file set. Never extract uploaded archives."""
    if not data or len(data)>LIMIT:
        raise ValueError("Expected a nonempty file under 64 MiB.")
    if not filename.lower().endswith(".zip"):
        return filename, {filename.casefold(): data}
    # ZipFile builds one Python object for every central directory entry before
    # infolist() is available. Leave headroom for incidental signatures in data.
    if data.count(b"PK\x01\x02") > 4096:
        raise ValueError("ZIP contains too many files. Remove artwork and caches.")
    with zipfile.ZipFile(io.BytesIO(data)) as archive:
        if len(archive.infolist()) > 192:
            raise ValueError("ZIP contains too many files. Remove artwork and caches.")
        files = {}
        seen = set()
        length = 0
        for info in archive.infolist():
            name = info.filename.replace("\\","/").casefold()
            key = name.removesuffix("/")
            mode = stat.S_IFMT(info.external_attr>>16)
            if ("\0" in info.orig_filename or ":" in name or len(name)>500 or info.flag_bits & 1 or
                    any(part in {"", ".", ".."} for part in key.split("/")) or key in seen or
                    mode not in (0, stat.S_IFDIR if info.is_dir() else stat.S_IFREG) or
                    info.external_attr & stat.FILE_ATTRIBUTE_REPARSE_POINT):
                raise ValueError("Unsafe, duplicate or encrypted ZIP member.")
            seen.add(key)
            if info.is_dir():
                continue
            length += info.file_size
            if length > LIMIT or info.file_size > MAX_XML:
                raise ValueError("ZIP exceeds 64 MiB total or 16 MiB per file.")
            if info.compress_type not in (zipfile.ZIP_STORED,zipfile.ZIP_DEFLATED):
                raise ValueError("ZIP must use stored or deflated members.")
            if name.endswith((".tmx",".pzw",".tbx",".json",".bmp")):
                files[name] = archive.read(info)
    for ext in (".pzw",".tmx",".tbx"):
        found = [key for key in files if key.endswith(ext)]
        if len(found)>1:
            raise ValueError(f"Multiple {ext} entry points. Provide one project and its companion files.")
        if found:
            return found[0],files
    raise ValueError("ZIP is missing an editable PZW, TMX or TBX project.")


def _values(text, n):
    tokens = (text or "").strip().rstrip(",")
    if tokens.count(",") != n-1:
        raise ValueError(f"Expected {n} CSV tile indices.")
    return [int(s) for s in tokens.split(",")]


def _unpack(text, n, compression):
    data = base64.b64decode("".join((text or "").split()),validate=True)
    if compression:
        if compression not in ("zlib","gzip"):
            raise ValueError(f"Unsupported layer compression: {compression}")
        stream = zlib.decompressobj(31 if compression=="gzip" else 15)
        data = stream.decompress(data,4*n+1)
        if not stream.eof or stream.unused_data:
            raise ValueError("Truncated or oversized compressed tile data.")
    if len(data) != 4*n:
        raise ValueError("Wrong number of packed tile indices.")
    return [i for i, in iter_unpack("<I",data)]


def _pair(text):
    pair = [int(s) for s in text.split(",",2)]
    if len(pair)!=2:
        raise ValueError(f"Expected x,y. Found {text[:32]}")
    return pair


def _grid_size(root,maxsize):
    w,h = int(root.get("width","0")),int(root.get("height","0"))
    if min(w,h)<1 or max(w,h)>maxsize:
        raise ValueError(f"Expected dimensions between 1 and {maxsize}.")
    return w,h


def _clip_key(room, cx, cy):
    x,y,w,h = (room[k] for k in ("x","y","w","h"))
    x1,y1 = max(cx*256,x),max(cy*256,y)
    x2,y2 = min(cx*256+256,x+w),min(cy*256+256,y+h)
    if x1<x2 and y1<y2:
        return (room["name"],room["z"],x1,y1,x2-x1,y2-y1)
    return None


class _Reader:
    def __init__(self, filename, data):
        entry,self.files = _source(filename,data)
        self.entry = entry
        name = re.sub(r"[^a-zA-Z0-9 ]"," ",PurePosixPath(entry).stem)[:50].strip()
        name = "Imported " + (name or "map")
        self.doc = dict(version=1,name=name,id="ZM_"+name.replace(" ","_"),origin=[0,0],
                        size=[1,1],ground=DEFAULT_GROUND,layers={},spawn=[128,128,0],
                        rooms=[],parking=[],roads=[],heat={})
        self.warnings = []
        self.n = 0
        self.work = 0
        self.explicit = set()
        self.has_spawn = False
        self.metadata = False

    def warn(self,msg):
        msg = msg[:200]
        if len(self.warnings)<40 and msg not in self.warnings:
            self.warnings.append(msg)

    def consume(self,n):
        self.work += n
        if self.work>MAX_WORK:
            raise ValueError("Too many layer positions for one import.")

    def sibling(self, path):
        path = path.replace("\\","/").casefold()
        # WorldEd may save absolute compiler paths. Never open them. Resolve only
        # a matching filename shipped in the same ZIP folder as the PZW.
        if path.startswith("/") or re.match(r"^[a-z]:/",path):
            path = posixpath.basename(path)
            self.warn("Absolute references were resolved by filename beside the PZW in the ZIP.")
        if ":" in path or ".." in path.split("/"):
            raise ValueError("Use relative companions inside the project ZIP.")
        key = posixpath.normpath(posixpath.join(posixpath.dirname(self.entry.casefold()),path))
        return self.files.get(key)

    def tile(self, x, y, layer, value):
        if not (0 <= x < self.doc["size"][0]*256 and 0 <= y < self.doc["size"][1]*256):
            self.warn("Tiles outside the project were clipped.")
            return
        pos = f"{x},{y}"
        if layer=="0_Floor" and "voids" in self.doc:
            self.doc["voids"].pop(pos,None)
        if layer=="0_Floor" and value==self.doc["ground"] and pos not in self.explicit:
            self.doc["layers"].get(layer,{}).pop(pos,None)
            return
        self.n += 1
        if self.n>MAX_TILES:
            raise ValueError("Import would exceed 1.2 million explicit tiles.")
        self.doc["layers"].setdefault(layer,{})[pos] = value

    def room(self, name, z, x,y,w,h):
        if len(self.doc["rooms"])>=MAX_ROOMS:
            raise ValueError("Too many room rectangles.")
        self.doc["rooms"].append(dict(name=name,z=z,x=x,y=y,w=w,h=h))

    def tm_layers(self, node, level):
        label = node.get("name","")
        if re.match(r"^-?\d+_",label):
            z,label = label.split("_",1)
        else:
            z = node.get("level","0")
        return int(z)+level,label

    def bitmap(self, root, x,y,w,h):
        colors = {" ".join(map(str,rgb)): tile for rgb,tile in TERRAIN.items()}
        for img in root.findall("bmp-image"):
            if img.get("index") != "0":
                self.warn("Additional terrain bitmap omitted.")
                continue
            self.warn("Converted supported bitmap terrain colors to individual tiles. Other rules and automatic blends were omitted.")
            self.consume(w*h)
            palette = [None]+[colors.get(e.get("rgb")) for e in img.findall("color")]
            for i,n in enumerate(_unpack(img.findtext("pixels"),w*h,"gzip")):
                if n and n<len(palette) and palette[n]:
                    self.tile(x+i%w,y+i//w,"0_Floor",palette[n])
                elif n:
                    self.warn("Unrecognized bitmap colors use the project ground.")

    def supported(self,z):
        low,high = (-32,31) if "vanilla" in self.doc else (-2,7)
        if not low<=z<=high:
            self.warn(f"Floor {z} omitted. This project supports {low} to {high}.")
            return False
        return True

    def tmx(self,root,ox=0,oy=0,level=0):
        w,h = _grid_size(root,256)
        orientation = root.get("orientation")
        if root.tag!="map" or orientation not in ("levelisometric","isometric","orthogonal"):
            raise ValueError("Expected a finite TileZed/Tiled map.")
        if root.get("infinite","0")!="0":
            raise ValueError("Infinite TMX maps are unsupported.")
        tw,th = int(root.get("tilewidth")),int(root.get("tileheight"))
        if not (0<tw<=2048 and 0<th<=2048):
            raise ValueError("Invalid TMX tile dimensions.")
        if orientation=="isometric":
            tw = th
        if any(e.tag not in ("tileset","layer","objectgroup","bmp-image","bmp-settings") for e in root):
            self.warn("TMX properties, groups and additional map elements were omitted.")
        starts, sheets = [], []
        for ts in root.findall("tileset"):
            if ts.get("source") or not ts.get("name"):
                raise ValueError("Use named, inline TMX tilesets. External TSX is unsupported.")
            if len(ts.get("name"))>140:
                raise ValueError("Tileset name is too long.")
            gid = int(ts.get("firstgid"))
            if gid<1 or (starts and gid<=starts[-1]):
                raise ValueError("Tileset firstgid values must increase.")
            starts.append(gid)
            sheets.append(ts.get("name"))
            if any(el.tag!="image" for el in ts):
                self.warn("Tile metadata and animations were omitted. Local sheet properties are used.")
        self.bitmap(root,ox,oy,w,h)
        cache = {}
        for node in root:
            if node.tag not in ("layer","objectgroup"):
                continue
            z,label = self.tm_layers(node,level)
            key = f"{z}_{label}"
            if not self.supported(z):
                continue
            shift = (z-level)*3 if orientation=="isometric" else 0
            x0,y0 = ox+shift,oy+shift
            if any(float(node.get(k,0))!=0 for k in ("x","y","offsetx","offsety")):
                raise ValueError(f"Layer offsets on {key} cannot be preserved.")
            if node.find("properties") is not None or node.get("visible")=="0" or node.get("opacity"):
                self.warn("Imported tile data without layer properties, visibility and opacity.")
            if node.tag=="objectgroup":
                for obj in node.findall("object"):
                    if label!="RoomDefs" or not obj.get("name") or any(
                        obj.find(k) is not None for k in ("polygon","polyline","point","ellipse")
                    ) or float(obj.get("rotation","0"))!=0:
                        self.warn(f"Omitted non-room or nonrectangular objects on {key}.")
                        continue
                    values = [float(obj.get(k,0))/scale for k,scale in
                              [("x",tw),("y",th),("width",tw),("height",th)]]
                    if not all(v.is_integer() for v in values):
                        raise ValueError("Room boundary does not align with the TMX grid.")
                    x,y,rw,rh = map(int,values)
                    self.room(obj.get("name"),z,x0+x,y0+y,rw,rh)
                    if self.metadata:
                        for field in ("source", "group"):
                            prop = obj.find("properties/property[@name='ZMRoom"+field.title()+"']")
                            if prop is not None:
                                self.doc["rooms"][-1][field] = prop.get("value")
                continue
            if key not in _LAYER_ORDER:
                self.warn(f"Unsupported layer {key} omitted.")
                continue
            if _grid_size(node,256)!=(w,h):
                raise ValueError(f"Unexpected dimensions for layer {key}.")
            self.consume(w*h)
            data = node.find("data")
            if data is None:
                raise ValueError(f"Missing layer data for {key}")
            if data.get("encoding")=="csv":
                values = _values(data.text,w*h)
            elif data.get("encoding")=="base64":
                values = _unpack(data.text,w*h,data.get("compression"))
            elif not data.get("encoding"):
                values = [int(e.get("gid","0")) for e in data.findall("tile")]
                if len(values)!=w*h:
                    raise ValueError(f"Wrong tile count on {key}")
            else:
                raise ValueError(f"Unsupported encoding on {key}")
            if key=="0_Floor" and not self.metadata and w==h==256 and ox==oy==0 and level==0:
                top = Counter(values).most_common(1)[0][0]
                idx = bisect_right(starts,top)-1
                if idx>=0:
                    self.doc["ground"] = f"{sheets[idx]}_{top-starts[idx]}"
            for i,gid in enumerate(values):
                if not gid:
                    continue
                if gid not in cache:
                    idx = bisect_right(starts,gid)-1
                    if gid>=0x10000000 or idx<0 or gid-starts[idx]>99999:
                        raise ValueError(f"Unresolved or flipped TMX tile {gid} on {key}.")
                    cache[gid] = f"{sheets[idx]}_{gid-starts[idx]}"
                self.tile(x0+i%w,y0+i//w,key,cache[gid])

    def tbx(self,root,ox=0,oy=0,level=0,standalone=False):
        if root.tag!="building" or root.get("version")!="4":
            raise ValueError("Expected BuildingEd v4 tile grids.")
        w,h = _grid_size(root,256)
        attributes = {p.get("name"):p.get("value","") for p in root.findall("properties/property")}
        if standalone:
            if "ZMOffset" in attributes:
                self.doc["origin"] = _pair(attributes["ZMOrigin"])
                self.doc["size"] = _pair(attributes["ZMSize"])
                self.doc["ground"] = attributes["ZMGround"]
                ox,oy = _pair(attributes["ZMOffset"])
                check(self.doc)
            else:
                ox,oy = (256-w)//2,(256-h)//2
        level += int(attributes.get("ZMBaseLevel",0))
        if "ZMHoles" in attributes:
            if attributes["ZMHoles"].count(",")>=w*h:
                raise ValueError("Too many TBX floor openings.")
            for pos in attributes["ZMHoles"].split(","):
                n = int(pos)
                if not 0<=n<w*h:
                    raise ValueError("Invalid TBX floor opening.")
                self.doc.setdefault("voids",{})[f"{ox+n%w},{oy+n//w}"] = 1
        if any(k not in ("ZMOrigin","ZMSize","ZMOffset","ZMGround","ZMBaseLevel","ZMHoles") for k in attributes):
            self.warn("Building metadata was omitted.")
        if (any(e.tag not in ("properties","room","user_tiles","used_tiles","used_furniture","floor") for e in root)
                or root.find("used_furniture/*") is not None or root.find("used_tiles/*") is not None
                or any(val!="0" for k,val in root.attrib.items() if k not in ("width","height","version"))):
            self.warn("TBX style references and parametric objects are unsupported. Only painted tiles and room grids were read.")
        tiles = [None]
        for tile in root.findall("user_tiles/tile"):
            name, n = tile.attrib["tile"].rsplit("_",1)
            if len(name)>140:
                raise ValueError("TBX sheet name is too long.")
            tiles.append(f"{name}_{int(n)}")
        rooms = [None]+[r.get("InternalName") or r.get("Name") for r in root.findall("room")]
        if not root.findall("floor"):
            raise ValueError("No floors in this TBX building.")
        for z,floor in enumerate(root.findall("floor"),level):
            if not self.supported(z):
                continue
            if floor.attrib or any(e.tag not in ("rooms","tiles") for e in floor):
                self.warn("Only ordered floors, rooms and user tile layers are supported in TBX.")
            if floor.find("rooms") is not None:
                self.consume(w*h)
                values = _values(floor.findtext("rooms"),w*h)
                # Row runs with the same span are one editable rectangular room.
                prev = {}
                for y in range(h):
                    x = 0
                    row = {}
                    while x<w:
                        i = values[y*w+x]
                        end = x+1
                        while end<w and values[y*w+end]==i:
                            end += 1
                        if i:
                            if not 0<i<len(rooms) or not rooms[i]:
                                raise ValueError(f"Unknown TBX room id {i}")
                            key = (x,end,i)
                            if key in prev:
                                room = prev[key]
                                room["h"] += 1
                            else:
                                self.room(rooms[i],z,ox+x,oy+y,end-x,1)
                                room = self.doc["rooms"][-1]
                            row[key] = room
                        x = end
                    prev = row
            for plane in floor.findall("tiles"):
                label = plane.get("layer","")
                if label not in NAMES:
                    self.warn(f"Unsupported TBX layer {label} omitted.")
                    continue
                n = (w+1)*(h+1)
                self.consume(n)
                for i,gid in enumerate(_values(plane.text,n)):
                    if not 0<=gid<len(tiles):
                        raise ValueError(f"Unknown TBX user tile {gid}")
                    if gid:
                        x,y = i%(w+1),i//(w+1)
                        self.tile(ox+x,oy+y,f"{z}_{label}",tiles[gid])

    def terrain(self,root,w,h):
        # Unconverted WorldEd sources can have blank cells with just a base
        # bitmap. Converted cells already carry the more precise tile data.
        mapped = {(int(c.get("x")),int(c.get("y"))) for c in root.findall("cell") if c.get("map")}
        covered = set()
        for bmp in root.findall("bmp"):
            if len(mapped)==w*h:
                break
            x,y = int(bmp.get("x","0")),int(bmp.get("y","0"))
            cw,ch = _grid_size(bmp,4)
            if not (0<=x<=w-cw and 0<=y<=h-ch):
                raise ValueError("Terrain BMP falls outside the project.")
            raw = self.sibling(bmp.get("path",""))
            if not raw:
                self.warn("Base terrain bitmap missing. Unmapped cells use the default ground.")
                continue
            self.consume(cw*ch*65536)
            with Image.open(io.BytesIO(raw),formats=["BMP"]) as im:
                if im.size!=(cw*256,ch*256):
                    raise ValueError("Terrain BMP needs 256 by 256 pixels per cell.")
                im = im.convert("RGB")
                self.warn("Mapped supported terrain colors to tiles. Vegetation masks, rules and automatic blends were omitted.")
                for cy in range(ch):
                    for cx in range(cw):
                        if (x+cx,y+cy) in mapped:
                            continue
                        covered.add((x+cx,y+cy))
                        for j in range(256):
                            for i in range(256):
                                tile = TERRAIN.get(im.getpixel((cx*256+i,cy*256+j)))
                                if tile:
                                    self.tile((x+cx)*256+i,(y+cy)*256+j,"0_Floor",tile)
                                else:
                                    self.warn("Unrecognized bitmap colors use the project ground.")
        return covered

    def pzw(self,root):
        if root.get("cellFormat")!="native-256":
            raise ValueError("Only WorldEd native-256 projects are supported. Legacy 300-square cells need conversion.")
        w,h = _grid_size(root,4)
        self.doc["size"] = [w,h]
        anchor = root.find("GenerateLots/worldOrigin")
        if anchor is not None:
            self.doc["origin"] = _pair(anchor.attrib["origin"])
        else:
            self.warn("World origin missing. Set the origin before compiling.")
        if any(e.tag not in ("GenerateLots","cell","bmp") for e in root):
            self.warn("PZW definitions and additional world settings were omitted.")
        raw = self.sibling("KnoxDraft.json")
        if raw is None:
            raw = self.sibling("ZomboidMapper.json")
        meta = {}
        if raw is not None:
            if len(raw)>MAX_XML or raw.count(b"[")>100000 or raw.count(b"{")>100000:
                raise ValueError("Invalid world metadata size.")
            meta = json.loads(raw.decode("utf-8-sig"))
            if not isinstance(meta,dict) or any(not isinstance(meta.get(k,[]),list)
                                                for k in ("explicitGround","zeroHeat","layerNames")):
                raise ValueError("Invalid project metadata.")
            for k in ("name","id","spawn","ground","roads","parking"):
                self.doc[k] = meta[k]
            self.doc.update({k:meta[k] for k in OPTIONAL if k in meta})
            check(dict(self.doc,rooms=meta["rooms"]))
            self.has_spawn = self.metadata = True
            self.explicit = set(meta.get("explicitGround",[]))
            for layer in meta.get("layerNames",[]):
                if layer not in _LAYER_ORDER:
                    raise ValueError(f"Invalid layer {layer}")
                self.doc["layers"][layer] = {}
            for pos in meta.get("zeroHeat",[]):
                self.doc["heat"][pos] = 0
            check(self.doc)

        heat = root.find("GenerateLots/ZombieSpawnMap")
        if heat is not None and heat.get("path"):
            data = self.sibling(heat.get("path"))
            if not data:
                self.warn("Zombie bitmap missing. Density defaults to zero.")
            else:
                with Image.open(io.BytesIO(data),formats=["BMP"]) as im:
                    if im.size!=(w*32,h*32):
                        raise ValueError("The zombie map needs 32 × 32 samples per cell.")
                    red = im.convert("RGB").getchannel("R").tobytes()
                    for i,v in enumerate(red):
                        if v:
                            self.doc["heat"][f"{i%(w*32)},{i//(w*32)}"] = v
        covered = self.terrain(root,w,h)
        seen = set()
        for cell in root.findall("cell"):
            cx,cy = int(cell.get("x")),int(cell.get("y"))
            if not (0<=cx<w and 0<=cy<h) or (cx,cy) in seen:
                raise ValueError("Duplicate or out-of-bounds PZW cell.")
            seen.add((cx,cy))
            if any(e.tag!="lot" for e in cell):
                self.warn("PZW zones and additional cell objects are omitted.")
            for node in [cell,*cell.findall("lot")]:
                source = node.get("map")
                if not source:
                    if node is cell and (cx,cy) not in covered:
                        self.warn("Unmapped PZW cells use the default ground.")
                    continue
                raw = self.sibling(source)
                if not raw:
                    raise ValueError(f"Missing {source[:90]}. Upload a ZIP with the PZW and its relative TMX/TBX companion files.")
                self.consume(len(raw)//4)
                x,y,z = cx*256,cy*256,0
                if node is not cell:
                    x += int(node.get("x",0))
                    y += int(node.get("y",0))
                    z = int(node.get("level",0))
                    self.warn("PZW lot placements were flattened into editable tile layers.")
                doc = _parse(raw)
                if doc.tag=="building":
                    self.tbx(doc,x,y,z)
                else:
                    self.tmx(doc,x,y,z)
        if len(seen | covered)<w*h:
            self.warn("Unmapped cells use the default ground.")
        if self.metadata:
            # Validate marker links only after reading the corresponding TMX tiles.
            if "proceduralTrees" in meta:
                self.doc["proceduralTrees"] = meta["proceduralTrees"]
            # Rejoin clipped rooms only if no external editor changed the source rectangles.
            def fragments(rooms):
                return Counter(key for r in rooms for cx in range(w) for cy in range(h)
                               if (key:=_clip_key(r,cx,cy)))
            if fragments(self.doc["rooms"])==fragments(meta["rooms"]):
                self.doc["rooms"] = meta["rooms"]
            else:
                if (any("source" in r for r in meta["rooms"]) and
                        any("group" not in r for r in self.doc["rooms"]) and
                        not any("source" in r for r in self.doc["rooms"])):
                    raise ValueError("The TMX room edits lost all native source references. "
                                     "Keep ZMRoomSource properties when editing imported rooms.")
                self.warn("External TMX room changes override the original room metadata.")

    def read(self):
        root = _parse(self.files[self.entry.casefold()])
        if root.tag=="world":
            self.pzw(root)
        elif root.tag=="map":
            self.tmx(root)
            self.warn("Standalone TMX occupies one cell. Unpainted ground uses the default terrain.")
        elif root.tag=="building":
            self.tbx(root,standalone=True)
            self.warn("Building imported as a tile footprint, without procedural construction styles.")
        else:
            raise ValueError("Expected a PZW world, TMX tile map or TBX v4 building.")
        if not self.has_spawn:
            if self.doc["rooms"]:
                r = self.doc["rooms"][0]
                self.doc["spawn"] = [r["x"]+r["w"]//2,r["y"]+r["h"]//2,r["z"]]
            self.warn("No spawn metadata. A provisional spawn was chosen. Check origin and spawn before exporting.")
        check(self.doc)
        if len(json.dumps(self.doc,ensure_ascii=False,separators=(",",":")).encode())>LIMIT:
            raise ValueError("Expanded project exceeds 64 MiB.")
        return self.doc,self.warnings


def import_project(filename: str, data: bytes) -> tuple[dict,list[str]]:
    """Read a standalone XML map or self-contained archive. Return project and diagnostics."""
    try:
        return _Reader(filename,data).read()
    except (ET.ParseError,zipfile.BadZipFile,OSError,KeyError,IndexError,TypeError,
            AttributeError,OverflowError,RuntimeError,zlib.error,Image.DecompressionBombError) as exc:
        raise ValueError(f"Invalid or incomplete source data: {str(exc)[:180]}") from exc
