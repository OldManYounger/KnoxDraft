# SPDX-License-Identifier: MPL-2.0
"""Version 1 project documents, input validation, recovery and a starter scene."""
from __future__ import annotations

import json
import os
from pathlib import Path
import random
import re
import tempfile
import threading

from alder import Scene, GRASS, ROAD, rectangle
from mapper_config import ROOT

# Both edges share one square. Keep each secondary slot next to the first
# so both walls precede their frames, doors and glass in exported tile stacks.
LAYERS = ("Floor","FloorOverlay","Walls","Walls2","Frames","Frames2",
          "Doors","Doors2","Windows","Windows2","Furniture","Furniture2","Vegetation","RoofGable","Roof","RoofTrim","RoofEaves")
MAX_BYTES = 64 * 1024 * 1024
FOREST_BIOMES = frozenset((96,153,179,192,204,217,230,243,255))
TREE_MARKERS = frozenset(("jumbo_tree_01_0", *(f"vegetation_trees_01_{n}" for n in range(8,12))))
# Conservative terrain shared by the brush and all stock forest biomes.
FOREST_GROUND = re.compile(r"blends_natural_01_(?!(?:0|5|6|7|64|69|70|71)$)[0-9]+")
KEY = re.compile(r"[0-9a-f]{32}")
COORD = re.compile(r"(0|[1-9][0-9]{0,3}),(0|[1-9][0-9]{0,3})")
ROOM_SOURCE = re.compile(r"v(0|[1-9][0-9]{0,3})_(0|[1-9][0-9]{0,3})_(0|[1-9][0-9]{0,5})")
ROOM_GROUP = re.compile(r"building-[a-fA-F0-9]{32}")
TILE = re.compile(r'([^<>:"/\\|?*\x00-\x1f\x7f-\x9f\ud800-\udfff]{1,140})_(0|[1-9][0-9]{0,4})')
BAD_NAMES = re.compile(r"(?i)(CON|NUL|PRN|AUX|COM[0-9¹²³]|LPT[0-9¹²³]) *(?:\..*)?$")


def ensure(ok, reason):
    if not ok:
        raise ValueError(reason)


def text(value, pattern, label):
    ensure(isinstance(value,str) and re.fullmatch(pattern,value) and
           value.strip(" .")==value and not BAD_NAMES.fullmatch(value), f"Invalid {label}")
    return value


def ints(a,n):
    return isinstance(a,list) and len(a)==n and all(type(i) is int for i in a)


def valid_tile(value):
    match = isinstance(value,str) and TILE.fullmatch(value)
    return match and match[1].strip(" .")==match[1] and not BAD_NAMES.fullmatch(match[1])


def check(doc):
    """Reject malformed files before passing data to external compilers."""
    ensure(isinstance(doc,dict) and type(doc.get("version")) is int and doc["version"]==1,
           "This editor reads version 1 .zmap projects.")
    required = set("version name id origin size ground layers spawn rooms parking roads heat".split())
    optional={"vanilla","gameplay","dependencies","voids","publication","removedZones","editedZones","proceduralTrees"}
    ensure(required<=doc.keys()<=required|optional, "Project fields missing or unsupported.")
    text(doc["name"], r"[A-Za-z0-9][A-Za-z0-9 '\-_,.()]{0,59}", "project name. Use up to 60 letters, numbers and basic punctuation.")
    text(doc["id"], r"[A-Za-z][A-Za-z0-9_\-]{0,62}", "mod ID. Begin with a letter and use letters, numbers, underscores or hyphens.")
    ensure(ints(doc["size"],2) and all(1<=i<=4 for i in doc["size"]), "Use one to four cells on each axis.")
    ensure(ints(doc["origin"],2) and all(0<=i<=999 for i in doc["origin"]), "Cell coordinates must be between 0 and 999.")
    w,h = (i*256 for i in doc["size"])
    native="vanilla" in doc
    levels=range(-32,32) if native else range(-2,8)
    if native:
        from vanilla import check_metadata
        check_metadata(doc)

    if "removedZones" in doc or "editedZones" in doc:
        from reference_zones import resolve
        resolve(doc)
    ensure(ints(doc["spawn"],3) and doc["spawn"][2] in levels and all(0<=n<b for n,b in zip(doc["spawn"],(w,h))), "Spawn is outside the world.")
    ensure(valid_tile(doc["ground"]),"Invalid ground tile")
    layers = doc["layers"]
    names=(*LAYERS, *(f"Stack{i:02}" for i in range(1,33)))
    ensure(isinstance(layers,dict) and set(layers)<={f"{z}_{k}" for z in levels for k in names},"Invalid layer name or floor")
    ensure(isinstance(doc.get("voids",{}),dict), "Invalid ground holes")
    for p,n in doc.get("voids",{}).items():
        match=COORD.fullmatch(p)
        ensure(match and int(match[1])<w and int(match[2])<h and type(n) is int and n==1
               and isinstance(layers.get("0_Floor",{}),dict) and p not in layers.get("0_Floor",{}),
               "Invalid or painted ground hole")
    if set(doc)&{"gameplay","dependencies","publication"}:
        from map_features import check_features
        check_features(doc)
    ensure(isinstance(doc["heat"],dict),"Invalid heatmap")
    for layer, points in list(layers.items())+[("heat",doc["heat"])]:
        ensure(isinstance(points,dict),"Invalid tile positions")
        step = 8 if layer=="heat" else 1
        for pos, value in points.items():
            ensure(isinstance(pos,str),"Invalid coordinate")
            match = COORD.fullmatch(pos)
            ensure(match and int(match[1])*step<w and int(match[2])*step<h, f"Position outside project at {pos[:32]}")
            if layer=="heat":
                ensure(type(value) is int and 0<=value<=255,"Invalid heat value")
            else:
                ensure(valid_tile(value),"Invalid tile ID")
    # Marker coordinates inherit the bounds check on their matching layer tile.
    trees=doc.get("proceduralTrees",{})
    ensure(isinstance(trees,dict),"Invalid procedural tree positions.")
    vegetation=layers.get("0_Vegetation",{})
    for pos,red in trees.items():
        ensure(vegetation.get(pos) in TREE_MARKERS, "Missing ground-level procedural tree marker.")
        ensure(type(red) is int and red in FOREST_BIOMES, "Invalid procedural forest biome.")
    for group in ("rooms","parking","roads"):
        items = doc[group]
        ensure(isinstance(items,list) and len(items)<=10000, "Too many objects")
        for item in items:
            if group=="rooms":
                fields={"name","x","y","w","h","z"}
                ensure(isinstance(item,dict) and fields <= item.keys() <= fields|{"source","group"},
                       "Invalid room")
                if "source" in item:
                    ensure(native and isinstance(item["source"],str) and ROOM_SOURCE.fullmatch(item["source"])
                           and "group" not in item, "Invalid native room source.")
                if "group" in item:
                    token=item["group"]
                    ensure(isinstance(token,str) and (ROOM_GROUP.fullmatch(token) or
                           (native and ROOM_SOURCE.fullmatch(token))), "Invalid room group.")
                text(item["name"], r"[A-Za-z0-9_\- ]{1,80}", "room name")
                ensure(type(item["z"]) is int and item["z"] in levels, "Invalid room level")
                item = [item[k] for k in ("x","y","w","h")]
            ensure(ints(item,4),f"Invalid {group} bounds")
            x,y,dx,dy = item
            ensure(0<=x<x+dx<=w and 0<=y<y+dy<=h, f"Out-of-bounds {group} rectangle")
    return doc


def _warn_heat(doc, source_plans, issue):
    """Report newly painted high intensities once, with a jump to the peak."""
    ox, oy = doc["origin"]
    count = peak = 0
    for key, value in doc["heat"].items():
        if value < 32:
            continue
        x, y = map(int, key.split(","))
        if source_plans:
            original = source_plans[ox+x//32, oy+y//32].source.heat
            if value == original[x%32, y%32]:
                continue
        count += 1
        if value > peak:
            peak, pos = value, [x*8+4, y*8+4, 0]
    if count:
        unit = "chunk" if count == 1 else "chunks"
        issue("warning", f"High zombie heat in {count} changed {unit} (peak {peak}/255). "
              "Very high heat across many chunks can spawn thousands of zombies. "
              "Try 1–5 first and test on a new save.", pos)


def validate(doc, catalog):
    check(doc)
    issues = []
    def issue(level, message, pos=None):
        issues.append({"level":level, "message":message, "pos":pos})
    available = {f"{name}_{i}" for name,meta in catalog.items() for i in meta["tiles"]}
    undefined = {f"{name}_{i}":name for name,meta in catalog.items()
                 if meta.get("defined") is False for i in meta["tiles"]}
    missing, warned = set(), set()
    owners={name:m["owner"] for name,m in catalog.items() if m.get("owner")}
    if owners:
        required=set(doc.get("dependencies",[]))
        used={t.rsplit("_",1)[0] for points in doc["layers"].values() for t in set(points.values())}
        for sheet in (used|{doc["ground"].rsplit("_",1)[0]}) & owners.keys():
            if owners[sheet] not in required or not catalog[sheet]["defined"]:
                issue("error",f"{sheet} requires the installed tile provider {owners[sheet]}.")
    native=doc.get("vanilla")
    if native:
        from vanilla import verify_source
        try:
            verify_source(doc)
            from room_plans import building_warnings, plans
            source_plans = plans(doc)
        except (OSError,ValueError) as ex:
            issue("error",str(ex))
        else:
            _warn_heat(doc, source_plans, issue)
            issues.extend(building_warnings(doc, source_plans))
        allowed=set(native["stats"].get("missing",[]))
        if allowed:
            issue("warning",f"{len(allowed)} native sprites lack matching artwork. Preview substitutes are visual only. Original IDs are preserved.")
        available.update(allowed)
    else:
        _warn_heat(doc, None, issue)
        if any("group" in r for r in doc["rooms"]):
            from room_plans import building_warnings
            issues.extend(building_warnings(doc))
            groups = {}
            for r in doc["rooms"]:
                if "group" not in r:
                    continue
                cell = r["x"]//256, r["y"]//256
                if groups.setdefault(r["group"], cell) != cell:
                    issue("error", "A building group cannot span multiple cells.", [r["x"],r["y"],r["z"]])
                    break
    if set(doc)&{"gameplay","dependencies","publication"}:
        from map_features import validate_features
        validate_features(doc,catalog,issue)
    if native or any(row["kind"] == "basement" for row in doc.get("gameplay", ())):
        from basements import sites
        try:
            sites(doc, issue)
        except (OSError, ValueError) as ex:
            issue("error", str(ex))

    def warn_sheet(tile, pos=None):
        sheet = undefined[tile]
        if sheet not in warned:
            warned.add(sheet)
            issue("warning",f"{sheet} has artwork but no game tile definition. Check it in-game.",pos)

    if doc["ground"] not in available:
        issue("error","Missing default ground tile "+doc["ground"])
    elif doc["ground"] in undefined:
        warn_sheet(doc["ground"])
    x,y,z = doc["spawn"]
    key = f"{x},{y}"
    procedural=doc.get("proceduralTrees",{})
    floors=doc["layers"].get("0_Floor",{})
    voids=doc.get("voids",{})
    warned_ground=False
    for layer, positions in doc["layers"].items():
        for pos,tile in positions.items():
            if layer=="0_Vegetation" and pos in procedural:
                # Native generation markers have no standard 2x catalog artwork.
                # A paste or later terrain edit can bypass the brush's guard.
                if not warned_ground and (pos in voids or not FOREST_GROUND.fullmatch(floors.get(pos,doc["ground"]))):
                    issue("warning","A procedural tree is off the brush's natural ground. "
                          "Zomboid may skip it. Try grass such as blends_natural_01_32.",[*map(int,pos.split(",")),0])
                    warned_ground=True
                continue
            if tile not in available and tile not in missing:
                missing.add(tile)
                if len(missing)<=30:
                    issue("error",f"Missing tile {tile} on {layer}",[*map(int,pos.split(",")),int(layer.split("_")[0])])
            elif tile in undefined and undefined[tile] not in warned:
                warn_sheet(tile,[*map(int,pos.split(",")),int(layer.split("_")[0])])
    if len(missing)>30:
        issue("error", f"{len(missing)-30} more missing tile IDs.")

    # The compiler fills only unpainted squares on the ground floor.
    for layer in (*LAYERS,*(f"Stack{i:02}" for i in range(1,33))):
        if z==0 and layer=="Vegetation" and key in procedural:
            issue("error","Procedural tree at spawn.",doc["spawn"])
            continue
        default = doc["ground"] if z==0 and layer=="Floor" and key not in doc.get("voids",{}) else None
        tile = doc["layers"].get(f"{z}_{layer}",{}).get(key,default)
        if layer=="Floor" and tile is None:
            issue("error","No floor beneath the spawn point.",doc["spawn"])
        if tile not in available:
            continue
        sheet,i = tile.rsplit("_",1)
        if sheet not in catalog:
            if sheet.startswith(("vegetation_trees","jumbo_tree")):
                issue("error","Native tree at spawn.",doc["spawn"])
            continue
        meta = catalog[sheet]
        props = meta["props"].get(i,{})
        if any(flag in props for flag in ("solid","solidtrans","water","tree")):
            issue("error",f"Spawn may be blocked by {tile}.",doc["spawn"])
        elif layer=="Floor" and meta.get("defined") and "solidfloor" not in props:
            issue("error",f"{tile} does not provide a floor beneath the spawn point.",doc["spawn"])
    if not doc["rooms"]:
        issue("warning","No rooms defined. This map will spawn outdoors.")
    if not doc["layers"].get("0_Floor"):
        issue("warning","The ground uses only the project's default terrain.")
    for room in doc["rooms"]:
        a,b = room["x"],room["y"]
        if a//256!=(a+room["w"]-1)//256 or b//256!=(b+room["h"]-1)//256:
            issue("error","Room crosses a cell boundary. Split it into two rooms for this exporter.",[a,b,room["z"]])
    return issues


class Store:
    """Manual saves and recovery snapshots live in separate, atomically replaced files."""
    def __init__(self,folder):
        folder = Path(folder).absolute()
        self.folder = folder.parent.resolve()/folder.name
        self._check_folder()
        self.folder.mkdir(exist_ok=True,parents=True)
        self.lock = threading.RLock()

    def _check_folder(self):
        ensure(self.folder.resolve()==self.folder,"Invalid storage location")

    def path(self,key,recovery=False):
        ensure(isinstance(key,str) and KEY.fullmatch(key),"Invalid project key")
        ensure(type(recovery) is bool,"Invalid recovery flag")
        self._check_folder()
        p = self.folder/(key+(".auto" if recovery else "")+".zmap")
        ensure(not p.is_symlink() and p.resolve()==p,"Invalid storage location")
        return p

    def load(self,key,recovery=False):
        with self.lock:
            with self.path(key,recovery).open("rb") as f:
                size = os.fstat(f.fileno()).st_size
                ensure(size<=MAX_BYTES,"Project exceeds 64 MiB")
                data = f.read(size+1)
                ensure(len(data)==size,"Project changed while reading. Try again.")
            return check(json.loads(data.decode("utf-8")))

    def save(self,key,doc,recovery=False):
        payload = json.dumps(check(doc),ensure_ascii=False,separators=(",",":")).encode()
        ensure(len(payload)<=MAX_BYTES,"Project exceeds 64 MiB")
        with self.lock:
            path = self.path(key,recovery)
            self._write(path,payload)
            return {"key":key,"time":path.stat().st_mtime_ns//1000000}

    def _write(self,path,payload):
        tmp = tempfile.NamedTemporaryFile(dir=self.folder,delete=False)
        try:
            with tmp:
                tmp.write(payload)
                tmp.flush()
                os.fsync(tmp.fileno())
            os.replace(tmp.name,path)
        finally:
            Path(tmp.name).unlink(missing_ok=True)

    def _view_path(self):
        self._check_folder()
        path = self.folder/"last-view.json"
        ensure(not path.is_symlink() and path.resolve()==path,"Invalid storage location")
        return path

    @staticmethod
    def _check_view(view):
        ensure(isinstance(view,dict) and view.keys()=={"x","y","floor","scale","iso"}
               and type(view["iso"]) is bool and type(view["floor"]) is int
               and -32<=view["floor"]<=31 and all(type(view[k]) in (int,float)
               and 0<=view[k]<=1024 for k in ("x","y","scale"))
               and 0<view["scale"]<=192,"Invalid camera position")

    def remember(self,key,view):
        """Keep navigation local, separate from map edits and save timestamps."""
        with self.lock:
            self._check_view(view)
            if self.path(key).is_file():
                self._write(self._view_path(),json.dumps({"key":key,"view":view}).encode())
            return {}

    def _last_view(self):
        try:
            with self._view_path().open("rb") as f:
                stat=os.fstat(f.fileno())
                ensure(stat.st_size<=1024,"Invalid view file")
                data=json.loads(f.read(1025))
            ensure(isinstance(data,dict) and isinstance(data.get("key"),str)
                   and KEY.fullmatch(data["key"]),"Invalid project key")
            self._check_view(data.get("view"))
            return data["key"],data["view"],stat.st_mtime_ns
        except (OSError,ValueError,TypeError,RecursionError):
            return None,None,0

    def _files(self):
        self._check_folder()
        for path in self.folder.glob("*.zmap"):
            key = path.name.split(".")[0]
            auto = path.name.endswith(".auto.zmap")
            try:
                if self.path(key,auto).name==path.name and path.is_file():
                    yield key,auto,path.stat().st_mtime_ns
            except (OSError,ValueError):
                continue

    def resume(self):
        """Inspect timestamps first. Parse only as many maps as startup needs."""
        with self.lock:
            last,view,seen = self._last_view()
            saved, recoveries = {}, {}
            for key,auto,stamp in self._files():
                target = recoveries if auto else saved
                target[key] = stamp
            # Only a manual save makes a map eligible. Recovery-only drafts
            # remain available through File > Open project.
            drafts=max((t for key,t in recoveries.items() if key not in saved),default=0)
            def recent(key):
                return max(saved[key],recoveries.get(key,0),seen if key==last else 0)
            skipped=False
            for key in sorted(saved,key=lambda k:(recent(k),k==last,k),reverse=True):
                versions = [False]
                if key in recoveries:
                    versions = [True,False] if recoveries[key]>saved[key] else [False,True]
                for auto in versions:
                    try:
                        doc=self.load(key,auto)
                    except (OSError,ValueError,TypeError,RecursionError):
                        skipped=True
                        continue
                    return dict(project=doc,key=key,recovery=auto,view=view if key==last else None,
                                skipped=skipped,draftAvailable=drafts>recent(key))
            return dict(skipped=skipped,draftAvailable=bool(drafts))

    def listing(self):
        with self.lock:
            rows = []
            saved = {}
            # A damaged manual file must never hide the last usable autosave.
            for key,auto,stamp in sorted(self._files(),key=lambda row:row[1]):
                try:
                    if auto and key in saved and saved[key]>=stamp:
                        continue
                    doc = self.load(key,auto)
                    if not auto:
                        saved[key] = stamp
                    rows.append(dict(key=key,recovery=auto,name=doc["name"],size=doc["size"],
                                     origin=doc["origin"],time=stamp//1000000))
                except (OSError,ValueError,TypeError,RecursionError):
                    continue
            return sorted(rows,key=lambda row:(-row["time"],not row["recovery"]))


def starter():
    """An editable version of the game-tested cabin with an extended garden."""
    s = Scene("b")
    rng = random.Random(3512)
    layers = {name:{f"{x},{y}":tile for (x,y),tile in items.items()} for name,items in s.layers.items()}
    def put(x,y,tile,layer="Vegetation"):
        layers.setdefault("0_"+layer,{})[f"{x},{y}"] = tile
    for ix,iy in rectangle(0,s.road_y,256,s.road_width):
        put(ix,iy,rng.choice(ROAD),"Floor")
        if iy==135 and ix%6<4:
            put(ix,iy,"street_trafficlines_01_18","FloorOverlay")
    for ix,iy in rectangle(98,99,50,57):
        if iy in range(132,140) or f"{ix},{iy}" in layers["0_Floor"]:
            continue
        put(ix,iy,rng.choice(GRASS),"Floor")
        if rng.random()<.24:
            put(ix,iy,"blends_grassoverlays_01_"+str(rng.randrange(7)),"FloorOverlay")
    for x in range(113,134):
        if x not in (122,123,124,130,131,132):
            put(x,130,"fencing_01_5","Walls")
    for y in range(114,130):
        put(113,y,"fencing_01_4","Walls")
    for x in (122,124):
        for y in (127,128,129):
            put(x,y,"f_flowerbed_1_"+str((x+y)%2))
    for x,y in [(118,121),(118,122),(118,123),(118,124),(118,126),(119,126),(120,126),
                (125,126),(126,126),(128,120),(128,121),(128,125),(115,129),(116,129),
                (119,129),(132,121),(114,116),(114,117),(115,116),(131,117)]:
        put(x,y,"f_bushes_1_"+str(rng.choice([67,71,74,65])))
    trees = [(116,119),(115,125),(117,128),(120,115),(123,116),(127,114),(132,117),
             (130,122),(134,125),(135,128),(111,129),(109,125),(109,118),(121,111)]
    for x,y in rectangle(54,50,143,152):
        if 112<=x<=134 and 114<=y<=130 or 130<=y<=141:
            continue
        if rng.random()<.061:
            trees.append((x,y))
    for x,y in trees:
        put(x,y,rng.choice(["e_virginiapine_1_2","e_virginiapine_1_3","e_redmaple_1_3"]))
    x,y,w,h=s.house
    return check(dict(version=1,name="Alder Rest",id="ZM_AlderRestEditor",origin=[s.cx,s.cy],
                      size=[1,1],ground=GRASS[0],layers=layers,spawn=[*s.spawn,0],
                      rooms=[dict(name=s.room,x=x,y=y,w=w,h=h,z=0)],parking=[s.parking],
                      roads=[[0,s.road_y,256,s.road_width]],
                      heat={f"{i},{j}":n for (i,j),n in s.heat.items() if n}))
