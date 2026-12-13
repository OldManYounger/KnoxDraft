# SPDX-License-Identifier: MPL-2.0
"""Keep inherited map data visible when an imported vanilla cell is exported."""
from collections import Counter
from mmap import ACCESS_READ, mmap
from pathlib import Path
import re
from struct import pack, pack_into, unpack_from
from tempfile import TemporaryDirectory
import xml.etree.ElementTree as ET

from cell_reader import _Reader, _header
from editor_model import ensure
from mapper_paths import DATA as ROOT
from map_features import NAMED_ZONES, OPTIONS
import vanilla


def _new_rooms(doc):
    """Only new ground-level rooms need a generated map footprint."""
    originals = Counter()
    ox, oy = doc["origin"]
    for x, y in vanilla.coordinates(doc["origin"], doc["size"]):
        header = _header(_Reader(vanilla.SOURCE/f"{x}_{y}.lotheader"))
        for room in header.rooms:
            if room.z:
                continue
            for i, j, w, h in room.rects:
                a, b = max(i, 0), max(j, 0)
                u, v = min(i+w, 256), min(j+h, 256)
                if u > a and v > b:
                    originals[(x-ox)*256+a, (y-oy)*256+b, u-a, v-b] += 1
    for room in doc["rooms"]:
        if not room["z"]:
            rect = tuple(room[k] for k in ("x", "y", "w", "h"))
            if originals[rect]:
                originals[rect] -= 1
            else:
                yield room


_ZONE = re.compile(
    r"""\{ name = "([A-Za-z0-9 .,'()_&\-]{0,80})", type = "([A-Za-z]+)", x = (\d+), y = (\d+), """
    r'z = (-?\d+), width = (\d+), height = (\d+)'
    r'(?:, properties = \{ Direction = "([NESW])"(?:, FaceDirection = true)? \})? \},'
)



def _regions(data, objects_text):
    # doMapZones() in metazoneHandler.lua clears previous zones for objects.lua,
    # but adds rectangular regions.lua records without clearing inherited zones.
    lines = objects_text.strip().splitlines()
    if re.fullmatch(r"objects\s*=\s*\{\s*\}", objects_text.strip()):
        return 0
    ensure(lines and lines[0].strip() == "objects = {" and lines[-1].strip() == "}",
           "Expected a generated map zone table.")
    records = []
    for line in lines[1:-1]:
        match = _ZONE.fullmatch(line.strip())
        ensure(match, "Unsupported native map zone record.")
        name, zone, x, y, z, w, h, direction = match.groups()
        ensure((zone == "ParkingStall" and re.fullmatch(r"[a-zA-Z0-9_]+",name) and z=="0")
               or (zone in OPTIONS["zone"] and not direction and
                   (bool(name) if zone in NAMED_ZONES else not name and z=="0")),
               "Unsupported native map zone type.")
        records.append("    " + match[0])
    with (data/"regions.lua").open("x", encoding="utf-8", newline="\n") as stream:
        stream.write("\n".join(["regions = {", *records, "}", ""]))
    return len(records)


def _scan(raw, pos, count, remap=None):
    """Skip IGMB feature geometry unchanged, optionally remapping string indices."""
    def adjust(i):
        index, = unpack_from("<h", raw, i)
        ensure(0 <= index < len(remap), "Invalid map string reference.")
        pack_into("<h", raw, i, remap[index])

    for _ in range(count):
        if remap is not None:
            adjust(pos)
        rings = raw[pos+2]
        pos += 3
        for _ in range(rings):
            n, = unpack_from("<h", raw, pos)
            ensure(n >= 0, "Invalid map geometry.")
            pos += 2+4*n
        props = raw[pos]
        pos += 1
        if remap is not None:
            for i in range(props*2):
                adjust(pos+2*i)
        pos += 4*props
    return pos


def _binary(path, wanted=None):
    raw = path.read_bytes()
    magic, version, grid, width, height, count = unpack_from("<4s5i", raw)
    ensure((magic, version, grid) == (b"IGMB", 2, 256), f"Unsupported map format in {path.name}.")
    pos, words, records = 24, [], {}
    for _ in range(count):
        n, = unpack_from("<h", raw, pos)
        ensure(n >= 0, "Invalid map string.")
        words.append(raw[pos+2:pos+2+n])
        pos += 2+n
    for _ in range(width*height):
        x, = unpack_from("<i", raw, pos)
        pos += 4
        if x == -1:
            continue
        y, n = unpack_from("<ii", raw, pos)
        start = pos+8
        pos = _scan(raw, start, n)
        if wanted is None or (x, y) in wanted:
            ensure((x, y) not in records and n >= 0, "Invalid native map cell records.")
            records[x, y] = (n, raw[start:pos])
    ensure(pos == len(raw), f"Unexpected map records in {path.name}.")
    return words, records


def _merge_binary(doc, dest, wanted, additions):
    """Retain original feature bytes and reindex only the new, appended features."""
    words, records = _binary(vanilla.SOURCE/dest.name, wanted)
    original_count = sum(n for n, _ in records.values())
    if additions:
        extra_words, added = additions
        remap = []
        for word in extra_words:
            if word not in words:
                words.append(word)
            remap.append(words.index(word))
        for cell, (n, data) in added.items():
            count, prefix = records.get(cell, (0, b""))
            extra = bytearray(data)
            ensure(_scan(extra, 0, n, remap) == len(extra), "Unexpected new map features.")
            records[cell] = count+n, prefix+extra
    output = bytearray(pack("<4s5i", b"IGMB", 2, 256, *doc["size"], len(words)))
    for word in words:
        output.extend(pack("<h", len(word)) + word)
    for coord in vanilla.coordinates(doc["origin"], doc["size"]):
        if coord in records:
            n, data = records[coord]
            output.extend(pack("<iii", *coord, n) + data)
        else:
            output.extend(pack("<i", -1))
    with dest.open("xb") as stream:
        stream.write(output)
    ensure(_binary(dest) == (words, records), "Map features failed readback.")
    return original_count


_CELL = re.compile(rb'<cell\s+x="(-?\d+)"\s+y="(-?\d+)"\s*>')


def _merge_xml(dest, wanted, new_root):
    # The editable legacy XML uses a separate 300-square grid. Read only the
    # required cell subtrees instead of constructing the entire forest DOM.
    root = ET.Element("world", version="1.0")
    selected = {}
    with (vanilla.SOURCE/dest.name).open("rb") as src, mmap(src.fileno(), 0, access=ACCESS_READ) as raw:
        for match in _CELL.finditer(raw):
            coord = tuple(map(int, match.groups()))
            if coord not in wanted:
                continue
            end = raw.find(b"</cell>", match.end())
            ensure(end != -1 and coord not in selected, "Invalid source XML map cell.")
            selected[coord] = ET.fromstring(raw[match.start():end+7])
            root.append(selected[coord])
    if new_root is not None:
        for cell in new_root:
            coord = int(cell.get("x")), int(cell.get("y"))
            if coord in selected:
                selected[coord].extend(list(cell))
            else:
                root.append(cell)
    ET.indent(root)
    with dest.open("xb") as stream:
        ET.ElementTree(root).write(stream, encoding="utf-8", xml_declaration=True)


def write_companions(doc, data: Path, objects_text: str, map_writer) -> dict:
    """Inherit stock layers by default. Merge only cells with authored map features."""
    data = Path(data).resolve(strict=True)
    # Normalize only for comparison. Keep the extended path for nested exports.
    actual = Path(str(data).removeprefix("\\\\?\\"))
    ensure(actual.is_relative_to(ROOT/"build") and actual != ROOT/"build"
           and not actual.is_relative_to(vanilla.SOURCE.resolve()),
           "Expected a separate native build folder.")
    ensure(not (data/"objects.lua").exists(), "An objects.lua file would replace native zones.")
    vanilla.verify_source(doc)
    zones = _regions(data, objects_text)
    result = dict(zones="additive" if zones else "inherited", zoneRecords=zones,
                  streets="additive" if (data/"streets.xml").is_file() else "inherited",
                  biomeOverrides=sorted(p.name for p in (data/"maps").glob("biomemap_*.png")),
                  worldmap="inherited")
    new = dict(doc, rooms=list(_new_rooms(doc)))
    if (new["rooms"] or doc["roads"] or doc["parking"] or
            any(row["kind"] in ("parking", "road", "map") for row in doc.get("gameplay", []))):
        # ISMapDefinitions.lua closes each map directory after both terrain and
        # feature layers. A mod cell masks both lower-priority datasets.
        with TemporaryDirectory(dir=data) as tmp:
            temp = Path(tmp)
            map_writer(new, temp)
            additions = _binary(temp/"worldmap.xml.bin")
            wanted = set(additions[1])
            ensure(wanted, "The editor did not produce any requested map features.")
            xml = ET.parse(temp/"worldmap.xml").getroot()
            legacy = {(int(c.get("x")), int(c.get("y"))) for c in xml}
            original = _merge_binary(doc, data/"worldmap.xml.bin", wanted, additions)
            forest = _merge_binary(doc, data/"worldmap-forest.xml.bin", wanted, None)
            _merge_xml(data/"worldmap.xml", legacy, xml)
            _merge_xml(data/"worldmap-forest.xml", legacy, None)
            result.update(worldmap="merged", mapCells=len(wanted), nativeFeatures=original,
                          forestFeatures=forest, addedFeatures=sum(n for n, _ in additions[1].values()))
    vanilla.verify_source(doc)
    return result
