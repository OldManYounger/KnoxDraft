# SPDX-License-Identifier: MPL-2.0
"""Package B42.22.2 population coverage separately from the terrain and room headers."""
from struct import pack

from cell_reader import Cell, _Reader, _header, _lots
from editor_model import ensure
from mapper_config import LUA_DIR
from room_mod import _literal
from vanilla import SOURCE, coordinates
from vanilla_export import _header as encode_header


# One empty ground floor. The map loader expects a paired LOTP for each LOTH.
_EMPTY_LOTS = (pack("<4sii", b"LOTP", 1, 1024)
               + pack("<1024Q", *(8204 + 8*i for i in range(1024)))
               + pack("<ii", -1, 64)*1024)
_ZERO = bytes(1024)
_BASE = "Muldraugh, KY"


def _axis(region):
    return range(region*300//256, (region*300+299)//256 + 1)


def coverage(regions):
    """Cover every native cell the game can query for any enabled 300-square region.

    MapFiles tests only the NW and next diagonal header. Those can also enable
    adjoining regions, including ones that intersect three cells per axis.
    """
    pending = set(regions)
    cells = set()
    while pending:
        u, v = pending.pop()
        for x in _axis(u):
            for y in _axis(v):
                if (x, y) in cells:
                    continue
                cells.add((x, y))
                for i, j in ((x, y), (x-1, y-1)):
                    if (i, j) not in cells or (i+1, j+1) not in cells:
                        continue
                    a, b = (i*256+299)//300, (j*256+299)//300
                    if a*300//256 == i and b*300//256 == j:
                        pending.add((a, b))
    return cells


def _heat(folder, pos):
    path = folder / ("%d_%d.lotheader" % pos)
    if folder == SOURCE and not path.is_file():
        return _ZERO
    return bytes(_header(_Reader(path)).heat.values())


def install(doc, folder, version, data, title, summary):
    grids, changes, regions = {}, [], set()
    peak = count = 0
    for pos in coordinates(doc["origin"], doc["size"]):
        cx, cy = pos
        grid = grids[pos] = _heat(folder/"lots", pos)
        # An authored project starts with an empty heatmap. Imports retain the
        # original grid, so painting zero over positive stock heat is an edit.
        before = _heat(SOURCE, pos) if "vanilla" in doc else _ZERO
        edits = []
        for index, (old, value) in enumerate(zip(before, grid)):
            if old == value:
                continue
            x, y = divmod(index, 32)
            regions.add(((cx*256+x*8)//300, (cy*256+y*8)//300))
            edits.append((x, y, value))
            peak = max(peak, value)
        if edits:
            changes.append((cx, cy, edits))
            count += len(edits)
    if not changes:
        return

    slot, aux = (data.parent / (doc["id"]+suffix) for suffix in ("_HeatSlot", "_HeatData"))
    for directory in (slot, aux):
        directory.mkdir()
        (directory/"map.info").write_text(
            f"title={directory.name}\nlots={_BASE}\nfixed2x=true\n", encoding="utf-8", newline="\n")
    for pos in sorted(coverage(regions)):
        raw = grids[pos] if pos in grids else _heat(SOURCE, pos)
        heat = {divmod(i, 32): n for i, n in enumerate(raw)}
        blank = Cell(0, 0, [], [], [], heat, {}, {})
        header = aux / ("%d_%d.lotheader" % pos)
        lots = aux / ("world_%d_%d.lotpack" % pos)
        header.write_bytes(encode_header(blank))
        lots.write_bytes(_EMPTY_LOTS)
        decoded = _header(_Reader(header))
        _lots(_Reader(lots), decoded)
        ensure(decoded == blank, "Invalid population coverage for " + header.name)

    order = summary.get("mapOrder", [title, _BASE])
    lua = version/"media/lua/shared"
    lua.mkdir(parents=True, exist_ok=True)
    path = lua/("ZMHeat_" + doc["id"] + ".lua")
    with path.open("x", encoding="utf-8", newline="\n") as f:
        f.write("-- Generated from this map's verified native heat values.\n")
        names = (title, order[-2], slot.name, aux.name)
        f.write("local mapName, lastMap, slot, aux = " + ", ".join(map(_literal, names)) + "\n")
        f.write("local changes = {\n")
        for row in changes:
            f.write("    " + _literal(row) + ",\n")
        f.write("}\n" + (LUA_DIR / "heat_mod.lua").read_text(encoding="utf-8"))
    summary["mapOrder"] = [*order[:-1], slot.name, _BASE, aux.name]
    summary["heatChanges"] = dict(chunks=count, peak=peak)
