# SPDX-License-Identifier: MPL-2.0
"""Procedural basement markers and per-map registration for B42."""
from collections import defaultdict
from functools import lru_cache
import re

from editor_model import ensure
import vanilla

# Parse the two declarative TileZed tables, never execute a game's Lua file.
# A basement's actual occupied area is its building, excluding the wall strips.
# Access pieces use the declared size and may start outside the stair rectangle.
_ENTRY = re.compile(
    r'([A-Za-z_][A-Za-z_0-9]{0,127})\s*=\s*\{\s*width\s*=\s*(\d{1,3}),\s*height\s*=\s*(\d{1,3}),'
    r'\s*stairx\s*=\s*(-?\d{1,3}),\s*stairy\s*=\s*(-?\d{1,3}),\s*stairDir\s*=\s*"([NW])"\s*\},?'
)


@lru_cache(maxsize=2)
def _read(path, mtime, size, bins, entrances):
    from basement_headers import footprint
    ensure(size < 2**20, "Unexpected size of basement definitions.")
    layouts, access = {}, {}
    target = None
    for line in path.read_text(encoding="utf-8-sig").splitlines():
        line = line.split("--", 1)[0].strip()
        if line == "local procedural_basements = {":
            target = layouts
        elif line == "local procedural_basement_access = {":
            target = access
        elif line == "}":
            target = None
        elif target is not None and (m := _ENTRY.fullmatch(line)):
            name, w, h, sx, sy, direction = m.groups()
            w, h, sx, sy = map(int, (w, h, sx, sy))
            root = bins if target is layouts else entrances
            file = root / (name + ".pzby")
            if not file.is_file() or file.resolve() != file:
                continue
            if target is layouts:
                try:
                    w, h = footprint(file)
                except (OSError, ValueError):
                    continue
            if w and h:
                target[name] = dict(width=w, height=h, stairx=sx, stairy=sy, stairDir=direction)
    return layouts, access


def catalog():
    path = vanilla.SOURCE / "basements.lua"
    if not path.is_file():
        return {}, {}
    stat = path.stat()
    media = vanilla.GAME / "media"
    return _read(path, stat.st_mtime_ns, stat.st_size, media/"binmap", media/"basement_access")


def options():
    layouts, access = catalog()
    return dict(layouts=list(layouts.values()), access=access)


def check_site(row):
    x, y, w, h = row["box"]
    sx, sy = row.get("stairX"), row.get("stairY")
    # A one-tile axis is a special unbounded spawn in the game API.
    ensure(w >= 2 and h >= 2, "Select a basement area at least two tiles wide and deep.")
    ensure(type(sx) is int and type(sy) is int and 0 <= sx < w and 0 <= sy < h,
           "The basement stairs must be inside the footprint.")
    north = row["value"] == "N"
    ensure((sy+3 <= h and y+sy > 0) if north else (sx+3 <= w and x+sx > 0),
           "Keep all three stair tiles inside the footprint and the upper landing inside the map.")
    access = row.get("access", "")
    ensure(isinstance(access, str) and (not access or re.fullmatch(r"[a-zA-Z_][a-zA-Z_0-9]{0,127}", access)),
           "Invalid basement access name.")


def fits(layout, box, props):
    if layout["stairDir"] != ("N" if props["StairDirection"] == "N" else "W"):
        return False
    _, _, w, h = box
    x, y = props["StairX"] - layout["stairx"], props["StairY"] - layout["stairy"]
    return (w == 1 or h == 1 or
            0 <= x <= w-layout["width"] and 0 <= y <= h-layout["height"])


def _inherited(doc):
    from reference_zones import overlay
    removed = set(doc.get("removedZones", ()))
    edits = doc.get("editedZones", {})
    ox, oy = (n * 256 for n in doc["origin"])
    for item in overlay(vanilla.SOURCE/"objects.lua", doc["origin"], doc["size"]):
        if item["type"] != "Basement" or item["id"] in removed:
            continue
        row = edits.get(item["id"], item["record"])
        x, y = row["x"]-ox, row["y"]-oy
        # A zone straddling a seam belongs to the map owning its NW tile.
        if x < 0 or y < 0:
            continue
        props = row.get("properties") or {}
        anchor = dict(StairDirection=props.get("StairDirection", "N"),
                      StairX=props.get("StairX", 0), StairY=props.get("StairY", 0))
        if props.get("Access"):
            anchor["Access"] = props["Access"]
        yield (x, y, row["width"], row["height"]), anchor


class _Footprints:
    """Each scanline uses a bit per project tile, avoiding pairwise zone tests."""
    def __init__(self):
        self.rows = defaultdict(int)

    def mark(self, box):
        x, y, w, h = box
        bits = ((1 << w) - 1) << x
        for j in range(y, y+h):
            self.rows[j] |= bits

    def overlaps(self, box):
        x, y, w, h = box
        bits = ((1 << w) - 1) << x
        return any(self.rows[j] & bits for j in range(y, y+h))


def sites(doc, issue=None):
    """Resolve edits against the source records and protect fixed basement rooms."""
    rows = [r for r in doc.get("gameplay", ()) if r["kind"] == "basement"]
    original = list(_inherited(doc)) if "vanilla" in doc else []
    if not original and not rows:
        return []
    layouts, entrances = catalog()
    ensure(layouts, "No supported basement layouts found. Check the installed Build 42 mapping files.")
    w, h = (n * 256 for n in doc["size"])
    fixed, used = _Footprints(), _Footprints()
    for room in doc["rooms"]:
        if room["z"] == -1:
            fixed.mark([room[k] for k in ("x", "y", "w", "h")])
    out = []
    for box, props in original:
        if fixed.overlaps(box):
            if issue:
                issue("warning", "A fixed basement overlaps a vanilla basement zone. "
                      "The fixed rooms take priority. Move or delete the zone to resolve the overlap.", [*box[:2], 0])
            continue
        if not any(fits(layout, box, props) for layout in layouts.values()):
            if issue:
                issue("warning", "No installed layout fits this vanilla basement marker. "
                      "Adjust its footprint or stair position.", [*box[:2], 0])
            continue
        used.mark(box)
        out.append((box, props, True))
    for row in rows:
        box = row["box"]
        x, y = box[:2]
        props = dict(StairX=row["stairX"], StairY=row["stairY"], StairDirection=row["value"])
        ensure(not used.overlaps(box), "Overlapping procedural basement zones. Move or remove one of them.")
        ensure(not fixed.overlaps(box), "A procedural basement cannot overlap a fixed basement room.")
        if row.get("access"):
            access = entrances.get(row["access"])
            ensure(access and access["stairDir"] == row["value"],
                   "Choose a basement entrance that matches the stair direction.")
            left = x + row["stairX"] - access["stairx"]
            top = y + row["stairY"] - access["stairy"]
            ensure(0 <= left <= w-access["width"] and 0 <= top <= h-access["height"],
                   "The basement entrance extends outside the project.")
            props["Access"] = row["access"]
        ensure(any(fits(layout, box, props) for layout in layouts.values()),
               "No installed basement fits these stairs. Adjust the stair offset or enlarge the zone.")
        used.mark(box)
        out.append((box, props, False))
    # The game replaces all three ground tiles when the stairs generate.
    # The document can gain a new spawn after a basement marker was placed.
    spawns = {tuple(doc["spawn"])} if "spawn" in doc else set()
    spawns.update((r["box"][0], r["box"][1], r.get("z", 0))
                  for r in doc.get("gameplay", ()) if r["kind"] == "spawn")
    for box, props, _ in out:
        north = props["StairDirection"] == "N"
        x, y = box[0]+props["StairX"], box[1]+props["StairY"]
        for i in range(3):
            pos = (x if north else x+i, y+i if north else y, 0)
            if pos in spawns:
                message = "Move the player spawn off the procedural basement stairs."
                if issue:
                    issue("error", message, list(pos))
                else:
                    raise ValueError(message)
    return out


def install(doc, primary, secondary, summary):
    """Only the owner of the cell can register spawns. Do not replace objects.lua.

    Each directory gets the IDs and stair metadata of compatible installed
    templates. The game resolves the artwork, contents and access pieces itself.
    """
    from reference_zones import _lua
    plans = sites(doc)
    if not plans:
        return
    layouts, _ = catalog()
    ox, oy = (n * 256 for n in doc["origin"])
    folders = defaultdict(list)
    for box, props, _ in plans:
        dest = secondary if secondary and (box[0] // 256) % 2 else primary
        folders[dest].append((box, props))
    total = 0
    for dest, group in folders.items():
        allowed = {name: meta for name, meta in layouts.items()
                   if any(fits(meta, box, props) for box, props in group)}
        if not allowed:
            continue
        lines = ["-- KnoxDraft: use installed basement lots for cells owned by this map.",
                 "local api = Basements.getAPIv1()", "local map = " + _lua(dest.name),
                 "api:addBasementDefinitions(map, {"]
        for name, meta in allowed.items():
            lines.append(f"    [{_lua(name)}]={_lua(meta)},")
        lines.append("})")
        for (x, y, w, h), props in group:
            lines.append('api:registerBasementSpawnLocation(map, "", "Basement", '
                         f'{ox+x}, {oy+y}, 0, {w}, {h}, {_lua(props)})')
        with (dest/"basements.lua").open("x", encoding="utf-8", newline="\n") as stream:
            stream.write("\n".join(lines) + "\n")
        total += len(group)
    summary["basements"] = dict(registered=total, authored=sum(not old for _, _, old in plans))
