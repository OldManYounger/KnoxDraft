# SPDX-License-Identifier: MPL-2.0
"""Runtime-only headers for overlays on the same B42 cell as the vanilla map.

The complete, independently verified files in lots/ are never opened for writing.
B42 loads room records from each lot directory, even under a tile override. A
second copy of an inherited building therefore reuses IDs starting from zero.
"""
from hashlib import sha256
from pathlib import Path
from struct import pack_into, unpack_from

from cell_reader import _Reader, _header, _lots
from editor_model import ensure
from room_plans import plans
import vanilla
from vanilla_export import _header as encode_header


def _suppressed(room_ids, rooms, x, y, footprint):
    # MapFiles.postLoad infers coverage of an old 300-square map cell from
    # diagonally adjacent 256-square lotheaders in one directory.
    rects = [rect for i in room_ids for rect in rooms[i].rects]
    bx = x*256 + min(r[0] for r in rects)
    by = y*256 + min(r[1] for r in rects)
    cx = (bx//300)*300//256
    cy = (by//300)*300//256
    return (cx, cy) in footprint and (cx+1, cy+1) in footprint


def _remap_pack(path, cell, inherited):
    """Discard stale room references, retaining every offset, run and palette index."""
    reader = _Reader(path)
    data = bytearray(reader.data)
    cursor = 12+8*1024
    while cursor < len(data):
        count, room = unpack_from("<ii", data, cursor)
        if count == -1:
            cursor += 8
            continue
        ensure(count >= 2, "Invalid native LOTP square record.")
        if room >= 0:
            pack_into("<i", data, cursor+4, -1 if room < inherited else room-inherited)
        cursor += (count+1)*4
    reader.data = bytes(data)
    _lots(reader, cell)
    return reader.data


def runtime_pair(doc, folder, x, y, *, footprint=None):
    """Return LOTH and LOTP bytes for one absolute cell, leaving lots/ intact.

    footprint is the set of native cells in the same map directory. Pass a
    column's coordinates when staging separate column directories. Otherwise
    the whole project is assumed to occupy one directory.
    """
    coords = set(vanilla.coordinates(doc["origin"], doc["size"]))
    footprint = coords if footprint is None else set(footprint)
    ensure((x, y) in footprint and footprint <= coords, "Cell outside the runtime map directory.")
    name = f"{x}_{y}.lotheader"
    lots = Path(folder)/"lots"
    staged = _Reader(lots/name)
    local = _header(staged)
    source = _Reader(vanilla.SOURCE/name)
    ensure(sha256(source.data).hexdigest() == doc["vanilla"]["hashes"].get(name),
           "Installed vanilla header changed after import.")
    native = _header(source)
    pack = lots/f"world_{x}_{y}.lotpack"
    if not native.rooms:
        return staged.data, pack.read_bytes()
    changed = local.rooms != native.rooms or local.buildings != native.buildings
    if changed:
        ensure("rooms" in doc, "Unplanned buildings would reuse inherited building IDs.")
        plan = plans(doc)[x, y]
        ensure(plan.rooms == local.rooms and plan.buildings == local.buildings,
               "The edited building plan differs from the staged rooms.")
    coverage = [_suppressed(group, native.rooms, x, y, footprint) for group in native.buildings]
    if not changed and coverage and all(coverage):
        return staged.data, pack.read_bytes()
    ensure(not any(coverage),
           "This directory would mask only some vanilla buildings. Split it into single-column maps.")
    # The game loads the original metadata and the mod's native room-editor
    # updates. Emitting either set of rooms here would register them twice.
    count = len(local.rooms)
    local.rooms = []
    local.buildings = []
    payload = _remap_pack(pack, local, count)
    return encode_header(local), payload


def runtime_header(doc, folder, x, y, *, footprint=None):
    """Return the deployable header for one absolute native cell."""
    return runtime_pair(doc, folder, x, y, footprint=footprint)[0]


def runtime_lotpack(doc, folder, x, y, *, footprint=None):
    """Return the matching deployable pack with valid room indices."""
    return runtime_pair(doc, folder, x, y, footprint=footprint)[1]
