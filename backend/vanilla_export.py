# SPDX-License-Identifier: MPL-2.0
"""Patch copies of native 256-square cells, preserving source order and metadata."""
from collections import defaultdict
from hashlib import sha256
import json
from pathlib import Path
from struct import pack, pack_into, unpack_from

from cell_reader import read_cell
from room_plans import plans
from editor_assets import catalog
from editor_model import TREE_MARKERS, check, ensure
from mapper_paths import DATA as ROOT
import vanilla


def _changes(doc, original):
    """Compare semantic layers, including implicit ground and deliberately empty squares."""
    changes = defaultdict(dict)
    layers = doc["layers"]
    old_layers = original["layers"]
    for key in set(layers) | set(old_layers) | {"0_Floor"}:
        before, after = old_layers.get(key, {}), layers.get(key, {})
        z, name = key.split("_", 1)
        z = int(z)
        positions = before.keys() | after.keys()
        if key == "0_Floor":
            old_voids, voids = original.get("voids", {}), doc.get("voids", {})
            if original["ground"] == doc["ground"]:
                positions.update(old_voids.keys() ^ voids.keys())
            else:
                positions = (f"{x},{y}" for y in range(256*doc["size"][1])
                             for x in range(256*doc["size"][0]))
        for p in positions:
            left, right = before.get(p), after.get(p)
            if key == "0_Floor":
                if p not in old_voids:
                    left = left or original["ground"]
                if p not in voids:
                    right = right or doc["ground"]
            if left != right:
                x, y = map(int, p.split(","))
                square = x % 256, y % 256, z
                changes[x // 256, y // 256].setdefault(square, {})[name] = (left, right)
    return changes


def _stack(old, z, edits):
    # Replace existing slots in place even when the normal layer order differs.
    pairs = []
    for suffix, tile in zip(vanilla.stack_layers(old, z), old, strict=True):
        if suffix in edits:
            before, after = edits[suffix]
            ensure(tile == before, "The imported tile order differs from the installed source.")
            if not after:
                continue
            tile = after
        pairs.append((suffix, tile))
    for suffix in sorted(edits, key=vanilla.ORDER.get):
        before, after = edits[suffix]
        if before is None:
            index = next((i for i, (s, _) in enumerate(pairs)
                          if vanilla.ORDER[s] > vanilla.ORDER[suffix]), len(pairs))
            pairs.insert(index, (suffix, after))
    return [tile for _, tile in pairs]


def _tile_bits(tile, art):
    """Return (affected bits, new values) for B42 ground collision flags."""
    if not tile:
        return 0, 0
    name, _, index = tile.rpartition("_")
    p = art.get(name, {}).get("props", {}).get(index, {})
    mask = value = 0
    if "water" in p:
        mask, value = 9, 8
    elif "tree" in p or tile in TREE_MARKERS:
        mask = 1
    elif "solid" in p or "solidtrans" in p:
        mask = value = 1
    for side, bit in (("N", 2), ("W", 4)):
        if "Hoppable"+side in p:
            mask |= bit
        elif any(k in p for k in ("WallNW", "WallNWTrans", "Wall"+side, "Wall"+side+"Trans",
                                  "DoorWall"+side, "Window"+side, "window"+side, "doorFr"+side)):
            mask |= bit
            value |= bit
    return mask, value


def _flags(previous, edits, stack, art):
    # Vanilla can have exceptions to the current definitions. Change only relevant bits.
    if not stack:
        return (previous & 16) | 32
    affected = 32
    for change in edits.values():
        for tile in change:
            affected |= _tile_bits(tile, art)[0]
    bits = 0
    for tile in stack:
        mask, value = _tile_bits(tile, art)
        bits = (bits & ~mask) | value
    return (previous & ~affected) | (bits & affected)


def _header(cell):
    data = bytearray(pack("<4sii", b"LOTH", 1, len(cell.palette)))
    for tile in cell.palette:
        data.extend(tile.encode("utf-8") + b"\n")
    data.extend(pack("<5i", 8, 8, cell.min_z, cell.max_z, len(cell.rooms)))
    for room in cell.rooms:
        data.extend(room.name.encode("utf-8") + b"\n")
        data.extend(pack("<ii", room.z, len(room.rects)))
        for rect in room.rects:
            data.extend(pack("<4i", *rect))
        data.extend(pack("<i", len(room.objects)))
        for obj in room.objects:
            data.extend(pack("<3i", *obj))
    data.extend(pack("<i", len(cell.buildings)))
    for group in cell.buildings:
        data.extend(pack(f"<{1+len(group)}i", len(group), *group))
    data.extend(cell.heat[divmod(i, 32)] for i in range(1024))
    return bytes(data)


def _records(raw, start, end):
    """Yield occupied square offsets and original record bytes from a validated LOTP chunk."""
    pos = 0
    while start < end:
        count, value = unpack_from("<ii", raw, start)
        if count == -1:
            pos += value
            start += 8
        else:
            after = start + 4*(count+1)
            yield pos, raw[start:after]
            start = after
            pos += 1


def _room_indices(raw, low):
    # The general cell reader validates these IDs but does not expose them.
    offsets = (*unpack_from("<1024Q", raw, 12), len(raw))
    records = {}
    for i in range(1024):
        for n, record in _records(raw, offsets[i], offsets[i+1]):
            room, = unpack_from("<i", record, 4)
            if room >= 0:
                x, y = divmod(i, 32)
                records[x*8+(n//8)%8, y*8+n%8, low+n//64] = room
    return records


def _pack(raw, old_range, cell, changed):
    """Copy untouched chunks verbatim. Rewrite sparse runs only where required."""
    if not changed:
        return raw
    lookup = {tile: i for i, tile in enumerate(cell.palette)}
    updates = defaultdict(dict)
    for x, y, z in changed:
        chunk = (x//8)*32 + y//8
        index = (z-cell.min_z)*64 + x%8*8 + y%8
        updates[chunk][index] = [lookup[t] for t in cell.tiles.get((x, y, z), [])]
    offsets = (*unpack_from("<1024Q", raw, 12), len(raw))
    new_offsets = []
    prefix = 12 + 1024*8
    data = bytearray()
    shift = (old_range[0]-cell.min_z)*64
    capacity = (cell.max_z-cell.min_z+1)*64
    for i in range(1024):
        new_offsets.append(prefix+len(data))
        start, end = offsets[i:i+2]
        if i not in updates and old_range == (cell.min_z, cell.max_z):
            data.extend(raw[start:end])
            continue
        records = {n+shift: rec for n, rec in _records(raw, start, end)}
        for n, ids in updates.get(i, {}).items():
            previous = records.pop(n, None)
            if ids:
                room = unpack_from("<i", previous, 4)[0] if previous else -1
                records[n] = pack(f"<{2+len(ids)}i", len(ids)+1, room, *ids)
        cursor = 0
        for n in sorted(records):
            if n > cursor:
                data.extend(pack("<ii", -1, n-cursor))
            data.extend(records[n])
            cursor = n+1
        if cursor < capacity:
            data.extend(pack("<ii", -1, capacity-cursor))
    return raw[:12] + pack("<1024Q", *new_offsets) + data


def _collision(raw, changed, flags):
    if not changed:
        return raw
    chunks = {(x//8, y//8) for x, y in changed}
    codes = {0: 0, 1: 1, 8: 3, 16: 4, 32: 5}
    data = bytearray(raw[:2])
    cursor = 2
    for n in range(1024):
        cy, cx = divmod(n, 32)
        end = cursor + (65 if raw[cursor] == 2 else 1)
        if (cx, cy) not in chunks:
            data.extend(raw[cursor:end])
        else:
            values = bytes(flags[cx*8+x, cy*8+y] for y in range(8) for x in range(8))
            if values[0] in codes and values == values[:1]*64:
                data.append(codes[values[0]])
            else:
                data.append(2)
                data.extend(values)
        cursor = end
    return bytes(data)


def _footprint(room):
    return {(i, j, room.z) for x, y, w, h in room.rects
            for i in range(max(0, x), min(256, x+w))
            for j in range(max(0, y), min(256, y+h))}


def _apply_rooms(cell, plan, old_ids):
    """Update only membership that actually changed, preserving native -1 sentinels."""
    if not plan.updates:
        return {p: n for p, n in old_ids.items() if p in cell.tiles}
    expected = {p: plan.remap[n] for p, n in old_ids.items()
                if n in plan.remap and p in cell.tiles}
    removed, added = set(), {}
    original = {j: i for i, j in plan.remap.items()}
    for i, room in enumerate(cell.rooms):
        if i not in plan.remap:
            removed.update(_footprint(room))
    for j, room in enumerate(plan.rooms):
        old = cell.rooms[original[j]] if j in original else None
        if old and old.rects == room.rects and old.z == room.z:
            continue
        before = _footprint(old) if old else set()
        after = _footprint(room)
        removed.update(before-after)
        added.update((p, j) for p in after-before)
    for p in removed:
        expected.pop(p, None)
        if p[2] == 0:
            cell.flags[p[:2]] &= ~16
    for p, j in added.items():
        if p in cell.tiles:
            expected[p] = j
        if p[2] == 0:
            cell.flags[p[:2]] |= 16
    cell.rooms, cell.buildings = plan.rooms, plan.buildings
    return expected


def _update_indices(raw, low, expected):
    """LOTP indices occupy a fixed field in each nonempty record."""
    offsets = (*unpack_from("<1024Q", raw, 12), len(raw))
    data = bytearray(raw)
    for i in range(1024):
        x, y = divmod(i, 32)
        pos, square = offsets[i], 0
        while pos < offsets[i+1]:
            count, value = unpack_from("<ii", data, pos)
            if count == -1:
                pos += 8
                square += value
            else:
                key = x*8+(square//8)%8, y*8+square%8, low+square//64
                pack_into("<i", data, pos+4, expected.get(key, -1))
                pos += (count+1)*4
                square += 1
    return bytes(data)


def _cell(doc, dest, cx, cy, changes, plan, art):
    x, y = doc["origin"][0]+cx, doc["origin"][1]+cy
    key = f"{x}_{y}"
    names = (f"{key}.lotheader", f"world_{key}.lotpack", f"chunkdata_{key}.bin")
    native = tuple((vanilla.SOURCE / n).read_bytes() for n in names)
    cell = read_cell(vanilla.SOURCE, x, y)
    original_flags = cell.flags.copy()
    old_range = (cell.min_z, cell.max_z)
    palette = set(cell.palette)
    original_palette = palette.copy()
    touched_objects = sum((i, j, r.z) in changes for r in cell.rooms for _, i, j in r.objects)
    for pos in sorted(changes):
        i, j, z = pos
        edits = changes[pos]
        stack = _stack(cell.tiles.get(pos, []), z, edits)
        for tile in stack:
            if tile in TREE_MARKERS and tile not in original_palette:
                ensure(z==0 and f"{cx*256+i},{cy*256+j}" in doc.get("proceduralTrees",{}) and
                       edits.get("Vegetation",(None,None))[1]==tile,
                       f"A new {tile} must be a procedural tree on ground-level Vegetation.")
            if tile not in palette:
                sheet, _, index = tile.rpartition("_")
                ensure(tile in TREE_MARKERS or index in art.get(sheet, {}).get("bounds", {}),
                       f"Unknown tile {tile} on floor {z}. Only original native IDs or catalog tiles are allowed.")
                cell.palette.append(tile)
                palette.add(tile)
        if stack:
            cell.tiles[pos] = stack
            cell.min_z = min(cell.min_z, z)
            cell.max_z = max(cell.max_z, z)
        else:
            cell.tiles.pop(pos, None)
        if z == 0:
            cell.flags[i, j] = _flags(cell.flags[i, j], edits, stack, art)
    old_ids = _room_indices(native[1], old_range[0])
    expected_ids = _apply_rooms(cell, plan, old_ids)
    heat_edits = 0
    for (i, j), value in cell.heat.items():
        target = doc["heat"].get(f"{cx*32+i},{cy*32+j}", 0)
        if value != target:
            cell.heat[i, j] = target
            heat_edits += 1

    flag_edits = {p for p, v in cell.flags.items() if v != original_flags[p]}
    header = _header(cell)
    lotpack = _pack(native[1], old_range, cell, changes)
    if expected_ids != old_ids:
        lotpack = _update_indices(lotpack, cell.min_z, expected_ids)
    collision = _collision(native[2], flag_edits, cell.flags)
    payloads = (header, lotpack, collision)
    unchanged = not (changes or plan.updates or heat_edits)
    ensure(not unchanged or native == payloads, f"Unexpected byte changes in untouched cell {key}.")
    for name, payload in zip(names, payloads, strict=True):
        with (dest/name).open("xb") as stream:
            stream.write(payload)

    # Independent parser compares palette, all floors, stacks, rooms, buildings,
    # meta objects, heat and collision. Check the sparse room-index field separately.
    actual = read_cell(dest, x, y)
    ensure(actual == cell, f"Native cell {key} failed decoded comparison.")
    ensure(_room_indices((dest/names[1]).read_bytes(), actual.min_z) == expected_ids,
           f"Square room IDs changed in cell {key}.")
    digests = {}
    for name, raw in zip(names, native, strict=True):
        result = (dest/name).read_bytes()
        ensure(not unchanged or raw == result, f"Byte comparison failed for {name}.")
        digests[name] = dict(source=sha256(raw).hexdigest(), output=sha256(result).hexdigest(),
                             identical=raw == result)
    report = dict(cell=[x, y], files=digests, decoded=True, squares=len(cell.tiles),
                  levels=[cell.min_z, cell.max_z], tileEdits=len(changes), heatEdits=heat_edits,
                  collisionEdits=len(flag_edits), addedTiles=sorted(palette-original_palette),
                  rooms=len(cell.rooms), addedRooms=plan.added, buildings=len(cell.buildings),
                  removedRooms=len(plan.source.rooms)-len(plan.remap), changedBuildings=len(plan.updates),
                  roomIDs=len(expected_ids), roomObjects=sum(len(r.objects) for r in cell.rooms),
                  editedObjectSquares=touched_objects)
    return report, palette


def write_lots(doc, folder: Path, progress, *, foliage=None) -> dict:
    """Produce verified native copies only under an isolated project build directory."""
    folder = Path(folder).resolve(strict=True)
    ensure(folder.is_dir() and folder.is_relative_to(ROOT/"build") and folder != ROOT/"build"
           and not folder.is_relative_to(vanilla.SOURCE.resolve()),
           "Use a separate KnoxDraft build directory for a native export.")
    ensure("vanilla" in doc, "Expected a project imported from vanilla cells.")
    check(doc)
    progress("Checking installed source hashes and comparing the original cells")
    vanilla.verify_source(doc)
    original = vanilla.baseline(doc)
    changes = _changes(doc, original)
    if foliage is not None:
        from map_features import foliage_masks
        foliage.update(foliage_masks(doc,original))
    room_plans = plans(doc)
    del original
    dest = folder/"lots"
    dest.mkdir()
    reports = []
    tiles = set()
    art = catalog()
    for y in range(doc["size"][1]):
        for x in range(doc["size"][0]):
            edits = changes.pop((x, y), {})
            progress(f"Verifying native cell {x+doc['origin'][0]},{y+doc['origin'][1]} "
                     f"with {len(edits)} edited squares")
            plan = room_plans[doc["origin"][0]+x, doc["origin"][1]+y]
            report, palette = _cell(doc, dest, x, y, edits, plan, art)
            reports.append(report)
            tiles.update(palette)
            if report["editedObjectSquares"]:
                progress("Original room metadata retained at edited squares. Review vanilla-report.json.")
            if report["changedBuildings"]:
                progress(f"Verified {len(plan.updates)} edited building records")
    vanilla.verify_source(doc)
    summary = dict(cells=len(reports), squares=sum(r["squares"] for r in reports),
                   tiles=len(tiles), rooms=sum(r["rooms"] for r in reports))
    with (folder/"vanilla-report.json").open("x", encoding="utf-8") as stream:
        json.dump(dict(sourceVerified=True, summary=summary, cells=reports), stream, indent=2)
    progress("Verified all native cells and rechecked the installed map hashes")
    return summary
