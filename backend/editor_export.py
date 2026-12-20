# SPDX-License-Identifier: MPL-2.0
"""Compile an editor snapshot into verified local and private Workshop map mods."""
from __future__ import annotations

from collections import Counter, defaultdict
from hashlib import sha256
import json
from pathlib import Path
import shutil
from struct import pack
import subprocess
import tempfile
from threading import Lock
import time
import xml.etree.ElementTree as ET
from zipfile import ZIP_DEFLATED, ZipFile

from PIL import Image, ImageDraw, ImageFont

from cell_reader import read_cell
from editor_assets import catalog
from editor_interchange import layer_keys, cell_tmx
from editor_model import ensure, text, validate
from mapper_paths import DATA as ROOT, GAME
from reference import worlded

CREDIT = ("Thanks to The Indie Stone for creating Project Zomboid (https://projectzomboid.com/), "
          "which made this possible. This is an unofficial fan production for non-commercial "
          "purposes made under the Indie Stone Terms https://projectzomboid.com/blog/support/terms-conditions/")
_COMPILER = Lock()  # Serialize CPU-intensive native builds.


def _cells(doc):
    width, height = doc["size"]
    for y in range(height):
        for x in range(width):
            yield x, y


def _source(doc, folder):
    """Assign real cell TMXs so WorldEd bypasses its lossy color conversion step."""
    width, height = doc["size"]
    ox, oy = doc["origin"]
    heat = Image.new("RGB", (width*32, height*32))
    for coord, value in doc["heat"].items():
        heat.putpixel(tuple(map(int, coord.split(","))), (value, 0, 0))
    heat.save(folder/"zombies.bmp")
    (folder/"lots").mkdir()
    root = ET.Element("world", version="1.0", cellFormat="native-256",
                      width=str(width), height=str(height))
    export = ET.SubElement(root, "GenerateLots")
    ET.SubElement(export, "exportdir", path=(folder/"lots").as_posix())
    ET.SubElement(export, "ZombieSpawnMap", path=(folder/"zombies.bmp").as_posix())
    defs=GAME/"media/tile_definitions"
    if doc.get("dependencies"):
        from atlas import copy_definitions
        defs=Path(shutil.copytree(defs,folder/"definitions"))
        copy_definitions(doc["dependencies"], defs)
    ET.SubElement(export, "TileDefFolder", path=defs.as_posix())
    ET.SubElement(export, "worldOrigin", origin=f"{ox},{oy}")
    ET.SubElement(export, "numberOfThreads", count="1")
    for x, y in _cells(doc):
        cell = folder/f"cell_{x}_{y}.tmx"
        cell.write_bytes(cell_tmx(doc, x, y))
        ET.SubElement(root, "cell", x=str(x), y=str(y), map=cell.as_posix())
    pzw = folder/"world.pzw"
    ET.indent(root)
    ET.ElementTree(root).write(pzw, encoding="utf-8", xml_declaration=True)
    return pzw


def _compile(pzw, count):
    log = pzw.with_suffix(".log")
    with _COMPILER, log.open("xb") as output, worlded.private_compiler(GAME) as (exe, env):
        try:
            result = subprocess.run(
                [str(exe), "--generate-map=" + pzw.as_posix()],
                cwd=exe.parent, env=env, stdout=output, stderr=subprocess.STDOUT,
                timeout=120 + 20*count,
                creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0))
        except subprocess.TimeoutExpired as exc:
            raise RuntimeError(f"WorldEd timed out. No package published. See {log}") from exc
    lines = log.read_text(encoding="utf-8", errors="replace").splitlines()
    if result.returncode or not any(f"Generate Lots wrote {count} of {count} cells" in l for l in lines):
        detail = next((l for l in lines if "failed while" in l or "[CRITICAL]" in l), "")
        raise RuntimeError(f"WorldEd did not finish all {count} cells. {detail} See {log}")


def _apply_building_groups(doc, folder, cx, cy):
    """Apply an author's explicit groups to the new WorldEd header only.

    WorldEd chooses building membership by proximity. Match each compiled
    room by geometry, since its ID may differ from the document order. Keep
    IDs and object records intact so the lotpack needs no edits.
    """
    explicit = {}
    for room in doc["rooms"]:
        if "group" not in room or (room["x"]//256, room["y"]//256) != (cx, cy):
            continue
        rect = (room["x"]%256, room["y"]%256, room["w"], room["h"])
        key = room["name"], room["z"], rect
        ensure(key not in explicit, "Duplicate grouped room. Check for overlapping rooms.")
        explicit[key] = room["group"]
    if not explicit:
        return

    from cell_reader import _Reader, _header
    from vanilla_export import _header as encode_header
    ax, ay = doc["origin"][0]+cx, doc["origin"][1]+cy
    path = folder/"lots"/f"{ax}_{ay}.lotheader"
    ensure(path.resolve() == path and not path.is_symlink(), "Invalid compiled building header.")
    reader = _Reader(path)
    cell = _header(reader)
    ensure(encode_header(cell) == reader.data, "Unexpected WorldEd header format.")
    override = {}
    for i, room in enumerate(cell.rooms):
        groups = {explicit.pop((room.name, room.z, rect), None) for rect in room.rects}
        ensure(len(groups) == 1, "WorldEd combined rooms assigned to different buildings.")
        group = groups.pop()
        if group is not None:
            override[i] = group
    ensure(not explicit, "Could not match a grouped room in the WorldEd output.")
    buildings = {}
    for auto, building in enumerate(cell.buildings):
        for i in building:
            # Integer IDs are local to WorldEd. Explicit IDs are strings.
            buildings.setdefault(override.pop(i, auto), []).append(i)
    ensure(not override, "WorldEd excluded a grouped room from its building table.")
    grouped = list(buildings.values())
    if grouped != cell.buildings:
        cell.buildings = grouped
        temp = path.with_suffix(".building-groups")
        with temp.open("xb") as out:
            out.write(encode_header(cell))
        ensure(_header(_Reader(temp)) == cell, "Could not verify the new building groups.")
        temp.replace(path)


def _verify_cell(doc, folder, cx, cy):
    """Compare authored stacks with an independent parser, including ground and upper floors."""
    x0, y0 = cx*256, cy*256
    ax, ay = doc["origin"][0]+cx, doc["origin"][1]+cy
    cell = read_cell(folder/"lots", ax, ay)
    expected = {}
    for layer in layer_keys(doc):
        z = int(layer.split("_")[0])
        for key, tile in doc["layers"].get(layer, {}).items():
            x, y = map(int, key.split(","))
            if x0 <= x < x0+256 and y0 <= y < y0+256:
                pos = x-x0, y-y0, z
                if pos not in expected:
                    expected[pos] = [doc["ground"]] if z == 0 and layer != "0_Floor" else []
                expected[pos].append(tile)
    holes={(int(p.split(",")[0])-x0,int(p.split(",")[1])-y0,0) for p in doc.get("voids",{})}
    holes={p for p in holes if 0<=p[0]<256 and 0<=p[1]<256}
    for p in holes:
        if p in expected and expected[p][0]==doc["ground"]:
            expected[p].pop(0)
    ground = [doc["ground"]]
    for x in range(256):
        for y in range(256):
            pos = x, y, 0
            if cell.tiles.get(pos,[]) != expected.get(pos, [] if pos in holes else ground):
                raise ValueError(f"Compiled tile stack differs at {x+x0},{y+y0} on floor 0.")
    for (x, y, z), stack in expected.items():
        if z and cell.tiles.get((x, y, z)) != stack:
            raise ValueError(f"Compiled tile stack differs at {x+x0},{y+y0} on floor {z}.")
    ensure(len(cell.tiles) == 65536 - len(holes-expected.keys()) + sum(z != 0 for x, y, z in expected),
           f"Unexpected tiles in cell {ax},{ay}.")
    for (x, y), value in cell.heat.items():
        expected_heat = doc["heat"].get(f"{x+cx*32},{y+cy*32}", 0)
        ensure(value == expected_heat, f"Heatmap mismatch in cell {ax},{ay} at chunk {x},{y}.")
    rooms = Counter((r["name"], r["z"], r["x"]-x0, r["y"]-y0, r["w"], r["h"])
                    for r in doc["rooms"] if r["x"]//256 == cx and r["y"]//256 == cy)
    actual = Counter((r.name, r.z, *rect) for r in cell.rooms for rect in r.rects)
    ensure(rooms == actual, f"Room geometry changed in cell {ax},{ay}. Check for overlapping rooms.")
    return len(cell.tiles), set(cell.palette)


def _polygons(doc, grid):
    """Clip the same local footprints onto the XML (300) and native (256) grids."""
    cells = defaultdict(list)
    ox, oy = doc["origin"]
    shapes = [(r, "highway", "primary") for r in doc["roads"]]
    shapes.extend((r, "highway", "service") for r in doc["parking"])
    shapes.extend(((r["x"], r["y"], r["w"], r["h"]), "building", "yes")
                  for r in doc["rooms"] if r["z"] == 0)
    from map_features import map_shapes
    shapes.extend(map_shapes(doc))
    for (x, y, w, h), key, value in shapes:
        x, y = x+ox*256, y+oy*256
        for cy in range(y//grid, (y+h-1)//grid+1):
            for cx in range(x//grid, (x+w-1)//grid+1):
                left, top = max(0, x-cx*grid), max(0, y-cy*grid)
                right, bottom = min(grid, x+w-cx*grid), min(grid, y+h-cy*grid)
                points = [(left, top), (right, top), (right, bottom), (left, bottom)]
                cells[cx, cy].append((points, key, value))
    return cells


def _map_files(doc, data):
    root = ET.Element("world", version="1.0")
    for (cx, cy), features in _polygons(doc, 300).items():
        cell = ET.SubElement(root, "cell", x=str(cx), y=str(cy))
        for points, key, value in features:
            feature = ET.SubElement(cell, "feature")
            geometry = ET.SubElement(feature, "geometry", type="Polygon")
            coords = ET.SubElement(geometry, "coordinates")
            for x, y in points:
                ET.SubElement(coords, "point", x=str(x), y=str(y))
            ET.SubElement(ET.SubElement(feature, "properties"), "property", name=key, value=value)
    ET.indent(root)
    ET.ElementTree(root).write(data/"worldmap.xml", encoding="utf-8", xml_declaration=True)

    # IGMB v2, one indexed property and one four-point ring per feature.
    strings = ["Polygon", "highway", "primary", "service", "building", "yes"]
    if doc.get("gameplay"):
        from map_features import MAP_TAGS
        for pair in MAP_TAGS.values():
            for word in pair:
                if word not in strings:
                    strings.append(word)
    output = bytearray(pack("<4s5i", b"IGMB", 2, 256, *doc["size"], len(strings)))
    for word in strings:
        output += pack("<h", len(word)) + word.encode("ascii")
    cells = _polygons(doc, 256)
    for x, y in _cells(doc):
        cx, cy = doc["origin"][0]+x, doc["origin"][1]+y
        features = cells.get((cx, cy), [])
        if not features:
            # Native IGMB v2 uses a single negative X sentinel for an empty slot.
            output += pack("<i", -1)
            continue
        output += pack("<iii", cx, cy, len(features))
        for points, key, value in features:
            output += pack("<hBh", 0, 1, 4)
            for px, py in points:
                output += pack("<hh", px, py)
            output += pack("<Bhh", 1, strings.index(key), strings.index(value))
    (data/"worldmap.xml.bin").write_bytes(output)


def _preview(doc, path):
    """Draw a small map overview without packaging artwork from the game."""
    image = Image.new("RGB", (256, 256), "#14362f")
    draw = ImageDraw.Draw(image)
    width, height = doc["size"]
    scale = min(224/(256*width), 155/(256*height))
    dx, dy = 128 - scale*128*width, 93 - scale*128*height

    def rect(x, y, w, h, color):
        draw.rectangle((dx+x*scale, dy+y*scale, dx+(x+w)*scale, dy+(y+h)*scale), fill=color)

    rect(0, 0, width*256, height*256, "#527664")
    for x, y in _cells(doc):
        draw.rectangle((dx+x*256*scale, dy+y*256*scale, dx+(x+1)*256*scale, dy+(y+1)*256*scale),
                       outline="#709882")
    for road in doc["roads"]:
        rect(*road, "#f1deaa")
    for room in doc["rooms"]:
        if not room["z"]:
            rect(room["x"], room["y"], room["w"], room["h"], "#d4845a")
    x, y, _ = doc["spawn"]
    x, y = dx+x*scale, dy+y*scale
    draw.ellipse((x-4, y-4, x+4, y+4), fill="#f36849", outline="white", width=2)
    title = doc["name"]
    title = title if len(title) < 24 else title[:21]+"..."
    for label, ypos, size, ink in ((title, 197, 24, "#ffffe4"),
                                   (f"BUILD 42   /   {width} x {height} CELLS", 232, 13, "#ffc289")):
        while True:
            try:
                font = ImageFont.truetype("arialbd.ttf", size)
            except OSError:
                font = ImageFont.load_default(size=size)
            if draw.textlength(label, font=font) < 235 or size <= 10:
                break
            size -= 1
        draw.text((128, ypos), label, font=font, fill=ink, anchor="mm")
    image.save(path)


def _write(path, content):
    path.write_text(content.rstrip()+"\n", encoding="utf-8", newline="\n")


def _digests(directory):
    result = {}
    for path in sorted(directory.rglob("*")):
        ensure(path.resolve() == path, f"Unexpected link in package at {path.name}")
        if path.is_file():
            result[path.relative_to(directory).as_posix()] = sha256(path.read_bytes()).hexdigest()
    return result


def _archive(source, path):
    hashes = _digests(source)
    with ZipFile(path, "x", compression=ZIP_DEFLATED) as archive:
        for name in hashes:
            archive.write(source/name, f"{source.name}/{name}")
    with ZipFile(path) as archive:
        ensure({name: sha256(archive.read(name)).hexdigest() for name in archive.namelist()}
               == {f"{source.name}/{name}": h for name, h in hashes.items()},
               f"ZIP verification failed for {path.name}")
    return hashes


def _package_path(path):
    """Use extended Windows paths inside an already verified local build root."""
    if len(path.drive) == 2 and path.drive.endswith(":") and path.is_absolute():
        return Path("\\\\?\\" + str(path))
    return path


def _package(doc, folder, summary, foliage, proof):
    mod_id, name = doc["id"], doc["name"]
    title = name if name.lower().endswith(", ky") else name + ", KY"
    if (GAME/"media/maps"/title).exists():
        title += f" ({mod_id})"
    summary.update(id=mod_id, map=title)
    ox, oy = doc["origin"]
    x, y, z = doc["spawn"]
    spawn = x + ox*256, y + oy*256, z
    summary["spawn"] = list(spawn)
    width, height = doc["size"]
    desc = f"{name} replaces {width} x {height} map cells starting at {ox},{oy}. Start a new save."
    mod = _package_path(folder/"local"/mod_id)
    version, data = mod/"42", mod/"common/media/maps"/title
    version.mkdir(parents=True)
    data.mkdir(parents=True)
    poster = version/"poster.png"
    _preview(doc, poster)
    with Image.open(poster) as preview:
        ensure(preview.format == "PNG" and preview.size == (256, 256)
               and poster.stat().st_size <= 1000000, "Invalid Workshop preview")
        preview.verify()
    shutil.copyfile(poster, data/"thumb.png")
    publication=doc.get("publication",{})
    desc=(publication.get("description","")+" "+desc).strip()
    requires=",".join(doc.get("dependencies",[]))
    extra=("\nrequire="+requires if requires else "")+("\nauthor="+publication["author"] if publication.get("author") else "")
    _write(version/"mod.info",
           f"name={name}\nid={mod_id}\nversionMin=42.22.2\nposter=poster.png\ndescription={desc}"+extra)
    # Keep diagonal headers apart. The game treats diagonals in one folder as
    # legacy 300-cell coverage, which can hide parts of inherited buildings.
    split="vanilla" in doc and width>1 and height>1
    secondary=data.parent/(mod_id+"_East")
    link=""
    if split:
        secondary.mkdir()
        _write(secondary/"map.info",f"title={secondary.name}\nlots=Muldraugh, KY\nfixed2x=true")
        link=f"lots={secondary.name}\n"
        summary["mapOrder"]=[title,secondary.name,"Muldraugh, KY"]
    _write(data/"map.info",
           f"title={title}\n{link}lots=Muldraugh, KY\nfixed2x=true\ndescription={desc}\n"
           f"zoomX={spawn[0]}\nzoomY={spawn[1]}\nzoomS=15")
    _write(data/"spawnpoints.lua",
           "function SpawnPoints()\n"
           "    return { unemployed = {{ posX = %d, posY = %d, posZ = %d }} }\nend" % spawn)
    objects = ["objects = {"]
    for px, py, w, h in doc["parking"]:
        objects.append('    { name = "medium", type = "ParkingStall", x = %d, y = %d, '
                       'z = 0, width = %d, height = %d, properties = { Direction = "N" } },'
                       % (ox*256+px, oy*256+py, w, h))
    for px, py, w, h in doc["roads"]:
        objects.append('    { name = "", type = "Nav", x = %d, y = %d, '
                       'z = 0, width = %d, height = %d },' % (ox*256+px, oy*256+py, w, h))
    from map_features import write_features
    if write_features(doc,data,objects,spawn,foliage):
        summary["vanillaBiome"] = True
    if foliage:
        summary["foliageSquares"]=sum(65536-mask.histogram()[0] for mask in foliage.values())
    if doc.get("proceduralTrees"):
        summary["proceduralTrees"]=len(doc["proceduralTrees"])
    if any(row.get("vehicle") for row in doc.get("gameplay",())):
        from vehicle_zones import install as install_vehicles
        summary["vehicleDistributions"] = install_vehicles(doc,version)
    objects_text="\n".join([*objects,"}"])
    if "vanilla" in doc:
        from vanilla_companions import write_companions
        summary["companions"]=write_companions(doc,data,objects_text,_map_files)
        from room_mod import install
        install(doc, folder, version, title, summary)
        if doc.get("removedZones") or doc.get("editedZones"):
            from reference_zones import install as install_zone_filter
            install_zone_filter(doc, version, title, summary["companions"])
    else:
        _write(data/"objects.lua",objects_text)
        _map_files(doc, data)
    from basements import install as install_basements
    install_basements(doc, data, secondary if split else None, summary)
    for x, y in _cells(doc):
        key = f"{ox+x}_{oy+y}"
        if "vanilla" in doc:
            from vanilla_runtime import runtime_pair
            part=secondary if split and x%2 else data
            footprint={(ox+u,oy+v) for u,v in _cells(doc) if not split or u%2==x%2}
            header, payload=runtime_pair(doc,folder,ox+x,oy+y,footprint=footprint)
            (part/(key+".lotheader")).write_bytes(header)
            (part/("world_"+key+".lotpack")).write_bytes(payload)
            if header!=(folder/"lots"/(key+".lotheader")).read_bytes():
                summary.setdefault("inheritedHeaders",[]).append(key)
        else:
            for filename in (key+".lotheader","world_"+key+".lotpack"):
                shutil.copyfile(folder/"lots"/filename,data/filename)
        filename="chunkdata_"+key+".bin"
        shutil.copyfile(folder/"lots"/filename, (secondary if split and x%2 else data)/filename)

    from heat_mod import install as install_heat
    install_heat(doc, folder, version, data, title, summary)
    item = _package_path(folder/"Workshop"/mod_id)
    workshop_mod = item/"Contents/mods"/mod_id
    shutil.copytree(mod, workshop_mod)
    _write(item/"workshop.txt", f"version=1\ntitle={name}\ndescription={desc}\ndescription={CREDIT}\n"
           "tags=Build 42;Map\nvisibility=private")
    shutil.copyfile(poster, item/"preview.png")
    hashes = _archive(mod, folder/"local.zip")
    ensure(hashes == _digests(workshop_mod), "Local and Workshop mods differ.")
    _archive(item, folder/"Workshop.zip")
    _write(folder/"checks.json", json.dumps(dict(summary=summary, sha256=hashes), indent=2))
    if proof is not None:
        # Retain trusted evidence outside the user-writable output directory.
        proof.update(id=mod_id, map=title, sha256=hashes.copy())


def _folder(folder):
    folder = Path(folder).resolve(strict=True)
    ensure(folder.is_dir() and folder.is_relative_to(ROOT/"build") and folder != ROOT/"build",
           "Choose a build directory inside the working folder's build directory.")
    return folder


def build(project, folder: Path, progress, *, proof=None) -> dict:
    """Use a fresh directory for every export. Failed jobs retain sources and logs."""
    folder = _folder(folder)
    ensure(not any(folder.iterdir()), "Choose an empty build folder.")
    start = time.monotonic()
    errors = [i["message"] for i in validate(project, catalog()) if i["level"] == "error"]
    ensure(not errors, " ".join(errors[:3]))
    _write(folder/"project.zmap", json.dumps(project, separators=(",", ":")))
    if "vanilla" in project:
        from vanilla_export import write_lots
        from vanilla import verify_source
        foliage={}
        summary=write_lots(project,folder,progress,foliage=foliage)
        audit=json.loads((folder/"vanilla-report.json").read_text(encoding="utf8"))["cells"]
        matches=sum(int(v["identical"]) for cell in audit for v in cell["files"].values())
        summary["native"]=dict(identical=matches,total=len(audit)*3,edits=sum(c["tileEdits"] for c in audit))
        progress(f"{matches}/{len(audit)*3} native files identical to source")
        _archive(folder/"lots",folder/"native.zip")
        progress("Verified full cell archive. Packaging the separate playable copy.")
        _package(project,folder,summary,foliage,proof)
        verify_source(project)
        progress("Verified installed source hashes after export")
        return summary
    count = project["size"][0]*project["size"][1]
    progress(f"Writing {count} cell maps and the zombie heatmap")
    pzw = _source(project, folder)
    progress("Compiling native 256-square cells in WorldEd")
    _compile(pzw, count)
    squares, tiles = 0, set()
    for index, (x, y) in enumerate(_cells(project), 1):
        progress(f"Checking tiles, rooms and heat in cell {index} of {count}")
        _apply_building_groups(project, folder, x, y)
        occupied, palette = _verify_cell(project, folder, x, y)
        squares += occupied
        tiles.update(palette)
    summary = dict(cells=count, squares=squares, tiles=len(tiles), rooms=len(project["rooms"]))
    progress("Packaging and verifying the local mod and private Workshop item")
    from map_features import foliage_masks
    _package(project, folder, summary, foliage_masks(project),proof)
    progress(f"Verified both archives in {time.monotonic()-start:.1f} seconds")
    return summary


def confirm_launch(mod_id: str, *, reusable=False) -> bool:
    """A browser request alone cannot approve starting an external game."""
    import ctypes
    scope = ("the previously staged offline sample profile" if reusable
             else "a fresh offline profile")
    prompt = (f"Start Project Zomboid with {mod_id}?\n\n"
              f"The game will use {scope} and load this map's scripts. "
              "Your normal game saves stay separate.")
    # OK / Cancel, default Cancel. A missing desktop or failed prompt denies launch.
    return ctypes.windll.user32.MessageBoxW(None, prompt, "KnoxDraft · Confirm playtest", 0x10131) == 1


def launch(folder: Path, mod_id: str, proof: dict) -> dict:
    """Start a separate, user-playable game profile without a validation probe."""
    folder = _folder(folder)
    text(mod_id, r"[A-Za-z][A-Za-z0-9_\-]{0,62}", "mod ID")
    ensure(proof and proof["id"] == mod_id, "Export this map again before launching.")
    mod = _package_path(folder/"local"/mod_id)
    hashes = proof["sha256"]
    ensure("42/mod.info" in hashes
           and _digests(mod) == hashes, "The mod changed after export. Build it again.")
    game = GAME/"ProjectZomboid64.exe"
    ensure(game.is_file() and game.resolve()==game, "Verify the selected Project Zomboid installation.")
    ensure("\nrequire=" not in (mod/"42/mod.info").read_text(encoding="utf8"),
           "This isolated offline profile has no external mods. Export the ZIP and load its dependencies separately.")
    root = ROOT/"test-environment"
    ensure(root.resolve() == root, "Unexpected profile directory.")
    root.mkdir(exist_ok=True)
    profile = Path(tempfile.mkdtemp(prefix="editor-", dir=root))
    # Without an options version, the game's first-run initialization empties mods/default.txt.
    options = ["version=8", "width=1600", "height=900", "fullScreen=false",
               "borderless=false", "lockCursorToWindow=false"]
    # Let the player review any required terms in this isolated profile.
    _write(profile/"options.ini", "\n".join(options))
    dest = _package_path(profile/"mods"/mod_id)
    shutil.copytree(mod, dest)
    _write(profile/"mods/default.txt", f"VERSION = 1,\nmods\n{{\n    mod = {mod_id},\n}}\nmaps\n{{\n}}")
    _write(profile/"mods/reset-mods-42_00.txt", "Fresh Build 42 profile")
    ensure(_digests(dest) == hashes, "Copied profile differs from the export.")
    with (profile/"launcher.log").open("xb") as output:
        proc = subprocess.Popen([str(game), f"-cachedir={profile}", "-nosteam", "-modfolders", "mods"],
                                cwd=GAME, stdout=output, stderr=subprocess.STDOUT)
    return dict(pid=proc.pid, path=str(profile), map=proof["map"])
