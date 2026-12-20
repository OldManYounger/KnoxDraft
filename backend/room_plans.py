# SPDX-License-Identifier: MPL-2.0
"""Translate editable room rectangles into native buildings and game-side updates."""
from collections import Counter, defaultdict
from dataclasses import dataclass
from functools import lru_cache
from pathlib import Path

from cell_reader import Room, _header, _Reader
from editor_model import ensure, text
from editor_variants import CONFIG, _read
import vanilla


# Additional identifiers used in B42 map headers but absent from BuildingEd's
# RoomNames.txt. Keep case variants intact. Avoid reopening thousands of cells
# on every launch just to get these names.
_EXTRA_ROOM_TYPES = """
Bathroom Breakroom Carpenter Empty Office SurvivorCache2 arcade armysurplusguns
basementaccess bookclassic carupholsteryworkshop coldstorage cultistbedroom
decontamination derelict_controlroom derelict_steelfactorystorage electricroom
groceryfreezer guestbedroom mainhall meeting office_ranger porch prepper
prisonarmory prisonlibrary spiffoslocker tailorstorage tailorworkshop tunnel
""".split()


@lru_cache(maxsize=1)
def room_types():
    """Offer installed mapping-tool names, including rooms without loot tables."""
    names = set(_EXTRA_ROOM_TYPES)
    try:
        entries = _read(CONFIG / "RoomNames.txt").get("room", [])
    except (OSError, ValueError, IndexError):
        entries = []
    for entry in entries:
        try:
            names.add(text(entry.get("internal"), r"[A-Za-z0-9_ -]{1,80}", "room name"))
        except ValueError:
            continue
    if not entries:
        # Older tool installations can lack the room catalog.
        for path in vanilla.SOURCE.glob("*.lotheader"):
            try:
                names.update(room.name for room in _header(_Reader(path)).rooms)
            except (OSError, ValueError):
                continue
    names.update("livingroom bedroom bathroom kitchen garage storage office hall shed laundry".split())
    return sorted(names, key=lambda name: (name.casefold(), name))


@dataclass
class Plan:
    source: object
    rooms: list
    buildings: list
    # Original room index to index in the new header. Deleted rooms are absent.
    remap: dict
    # Only affected buildings, with None on the absent side of an addition/deletion.
    updates: list

    @property
    def added(self):
        return len(self.rooms)-len(self.remap)


def _key(r):
    return r["name"], r["z"], r["x"], r["y"], r["w"], r["h"]


def restore_room_sources(doc):
    """Upgrade a pre-ID copy in memory only when its installed source and room matches are exact."""
    meta = doc.get("vanilla")
    if not meta or "roomVersion" in meta:
        return doc
    try:
        vanilla.verify_source(doc)
        original = {}
        for x, y in vanilla.coordinates(doc["origin"], doc["size"]):
            cell = _header(_Reader(vanilla.SOURCE / f"{x}_{y}.lotheader"))
            for i, room in enumerate(cell.rooms):
                for view in vanilla.room_views(room, x, y, i, doc["origin"]):
                    key = _key(view)
                    if key in original:
                        return doc
                    original[key] = view["source"]
    except (OSError, ValueError):
        # A mismatched game update must not prevent opening or backing up an older copy.
        return doc
    rows = [r for r in doc["rooms"] if "group" not in r]
    counts = Counter(map(_key, rows))
    if any(counts[key] != 1 for key in original):
        return doc
    rooms = [dict(r, source=original[_key(r)]) if "group" not in r and _key(r) in original
             else r for r in doc["rooms"]]
    return dict(doc, rooms=rooms, vanilla=dict(meta, roomVersion=1))


def _outside(rect):
    x, y, w, h = rect
    return x < 0 or y < 0 or x+w > 256 or y+h > 256


def building_links(origin, size, source_plans=None):
    """Read native building membership and cross-cell protection together."""
    sources, owners = [], {}
    for cx, cy in vanilla.coordinates(origin, size):
        if source_plans is not None:
            native = source_plans[cx, cy].source
        else:
            path = vanilla.SOURCE/f"{cx}_{cy}.lotheader"
            if not path.is_file():
                continue
            native = _header(_Reader(path))
        for index,group in enumerate(native.buildings):
            ids = [f"v{cx}_{cy}_{i}" for i in group]
            owners.update(dict.fromkeys(ids,f"{cx},{cy}/{index}"))
            if any(_outside(rect) for i in group for rect in native.rooms[i].rects):
                sources.extend(ids)
    return sources,owners


def protected_rooms(origin, size):
    return building_links(origin,size)[0]


def building_warnings(doc, source_plans=None):
    """Flag a possible split at a shared edge or on directly stacked floors.

    Return one report per connected footprint. Include editable document
    indices for the grouping tool, never native room IDs or protected rooms.
    """
    rows = doc["rooms"]
    native = doc.get("vanilla")
    if native:
        if native.get("roomVersion") != 1 or all("source" in r for r in rows):
            return []
        protected, owners = building_links(doc["origin"], doc["size"], source_plans)
        protected = set(protected)
    else:
        if not any("group" in r for r in rows):
            return []  # WorldEd groups untouched blank-map rooms automatically.
        protected, owners = set(), {}

    parent = list(range(len(rows)))
    def root(i):
        while parent[i] != i:
            parent[i] = parent[parent[i]]
            i = parent[i]
        return i

    # Only index authored rooms. A map full of untouched city blocks must
    # neither produce original-vs-original warnings nor compare every pair.
    buckets = defaultdict(list)
    occupancy = defaultdict(int)
    membership = {}
    for i in sorted(range(len(rows)), key=lambda j: "source" in rows[j]):
        r = rows[i]
        label = r.get("source") or r.get("group")
        if label in protected or r["name"].lower() in ("outside", "emptyoutside"):
            continue
        if label and label.startswith("v") and label not in owners:
            continue  # No safe target in the installed building table.
        x, y, z = r["x"], r["y"], r["z"]
        right, bottom = x+r["w"], y+r["h"]
        cell = x//256, y//256
        if cell != ((right-1)//256, (bottom-1)//256):
            continue
        authored = "source" not in r
        if authored:
            # Overlapping definitions are invalid for export. Do not build
            # quadratic candidate lists for malformed imported projects.
            span = ((1 << r["w"])-1) << x
            if any(occupancy[z, b] & span for b in range(y, bottom)):
                continue
            for b in range(y, bottom):
                occupancy[z, b] |= span
        # Imported rooms can point at different sources in the same native
        # building. An ungrouped addition to a vanilla copy gets its own ID.
        membership[i] = owners.get(label, label) if label else (i if native else None)
        candidates = set()
        for a in range((x-1)//16, right//16+1):
            for b in range((y-1)//16, bottom//16+1):
                for level in (z-1, z, z+1):
                    candidates.update(buckets.get((cell, a, b, level), ()))
        for j in candidates:
            other = rows[j]
            dx = min(right, other["x"]+other["w"]) - max(x, other["x"])
            dy = min(bottom, other["y"]+other["h"]) - max(y, other["y"])
            if z == other["z"]:
                adjacent = (dx == 0 and dy > 0) or (dy == 0 and dx > 0)
            else:
                adjacent = dx > 0 and dy > 0
            if adjacent:
                parent[root(j)] = root(i)
        if authored:
            for a in range(x//16, (right-1)//16+1):
                for b in range(y//16, (bottom-1)//16+1):
                    buckets[cell, a, b, z].append(i)

    components = defaultdict(list)
    for i in membership:
        components[root(i)].append(i)
    warnings = []
    for component in components.values():
        count = len({membership[i] for i in component})
        if count <= 1:
            continue
        indices = [i for i in component if "source" not in rows[i]]
        first = rows[indices[0]]
        x, y, z = first["x"], first["y"], first["z"]
        wx, wy = x+doc["origin"][0]*256, y+doc["origin"][1]*256
        message = (f"Adjoining rooms near {wx}, {wy} on floor {z} belong to {count} buildings. "
                   "Parts of the roof may stay visible indoors. If these rooms share a building, "
                   "use Buildings → Group rooms.")
        warnings.append(dict(level="warning", code="building-groups", message=message,
                             pos=[x, y, z], indices=indices))
    return warnings


def _contains(rects, x, y):
    return any(a <= x < a+w and b <= y < b+h for a, b, w, h in rects)


def _objects(old, rects):
    """Move markers with a translated room and remove markers on deleted floor area."""
    if not old.objects or old.rects == rects:
        return old.objects
    dx = min(r[0] for r in rects) - min(r[0] for r in old.rects)
    dy = min(r[1] for r in rects) - min(r[1] for r in old.rects)
    if Counter((x+dx, y+dy, w, h) for x, y, w, h in old.rects) == Counter(rects):
        return [(kind, x+dx, y+dy) for kind, x, y in old.objects]
    # Some legacy door and window markers lie outside the room's floor.
    return [(kind, x, y) for kind, x, y in old.objects
            if _contains(rects, x, y) or not _contains(old.rects, x, y)]


def _check_overlap(rooms, changed, adjacent):
    """Check edited footprints against every level, preserving existing exceptions."""
    if not changed:
        return
    # Row bit masks keep checks bounded even on the densest Louisville cells.
    mask = defaultdict(int)
    def visit(name, z, rect, check):
        x, y, w, h = rect
        left, right = max(0, x), min(256, x+w)
        if left >= right:
            return
        span = ((1 << (right-left))-1) << left
        for row in range(max(0, y), min(256, y+h)):
            if check and mask[z, row] & span:
                raise ValueError(f"Room {name} overlaps another room rectangle on floor {z}.")
            mask[z, row] |= span
    for i, room in enumerate(rooms):
        if i not in changed:
            for r in room.rects:
                visit(room.name, room.z, r, False)
    for room in adjacent():
        for r in room.rects:
            visit(room.name, room.z, r, False)
    for i in sorted(changed):
        for r in rooms[i].rects:
            visit(rooms[i].name, rooms[i].z, r, True)


def _plan(doc, coord, native, desired, adjacent):
    cx, cy = coord
    ox, oy = (cx-doc["origin"][0])*256, (cy-doc["origin"][1])*256
    views = {}
    legacy = defaultdict(list)
    owner = {i: n for n, group in enumerate(native.buildings) for i in group}
    for i, room in enumerate(native.rooms):
        view = list(vanilla.room_views(room, cx, cy, i, doc["origin"]))
        if view:
            views[view[0]["source"]] = (i, view)
            for rect in view:
                legacy[_key(rect)].append(i)

    tagged = doc["vanilla"].get("roomVersion") == 1
    attached = defaultdict(list)
    extra = []
    for r in desired:
        source = r.get("source")
        if source:
            ensure(tagged and source in views, "Invalid native room reference or moved to another cell.")
            attached[views[source][0]].append(r)
        elif not tagged and "group" not in r and legacy.get(_key(r)):
            attached[legacy[_key(r)].pop()].append(r)
        else:
            extra.append(r)
    if not tagged:
        ensure(not any(legacy.values()), "Legacy project has changed native building rectangles. "
               "Import the source cells again to edit their original rooms.")

    rooms, remap, changed = [], {}, set()
    altered_buildings = set()
    for i, room in enumerate(native.rooms):
        old = views.get(f"v{cx}_{cy}_{i}")
        rows = attached.get(i, [])
        if old and Counter(map(_key, old[1])) != Counter(map(_key, rows)):
            ensure(i in owner, "This original room has no owning building.")
            altered_buildings.add(owner[i])
            if not rows:
                continue
            ensure(len({(r["name"], r["z"]) for r in rows}) == 1,
                   "All rectangles of one native room must share a name and level.")
            name = rows[0]["name"]
            if name == old[1][0]["name"]:
                name = room.name
            z = rows[0]["z"]
            rects = [(r["x"]-ox, r["y"]-oy, r["w"], r["h"]) for r in rows]
            if Counter(rects) == Counter(room.rects):
                rects = room.rects
            if z != room.z or rects != room.rects:
                changed.add(len(rooms))
            room = Room(name, z, rects, _objects(room, rects))
        remap[i] = len(rooms)
        rooms.append(room)

    existing = [[remap[i] for i in group if i in remap] for group in native.buildings]
    added = {}
    for n, r in enumerate(extra):
        label = r.get("group", n)
        if isinstance(label, str) and label.startswith("v"):
            ensure(label in views, "New room points at a source in another cell or an unknown room.")
            i = views[label][0]
            ensure(i in owner and i in remap, "The room used as a building anchor was deleted.")
            index = owner[i]
            altered_buildings.add(index)
            group = existing[index]
        else:
            group = added.setdefault(label, [])
        group.append(len(rooms))
        changed.add(len(rooms))
        rect = r["x"]-ox, r["y"]-oy, r["w"], r["h"]
        rooms.append(Room(r["name"], r["z"], [rect], []))

    buildings, updates = [], []
    for index, group in enumerate(existing):
        if index in altered_buildings:
            ensure(not any(_outside(rect) for i in native.buildings[index]
                           for rect in native.rooms[i].rects),
                   "This native building spans a cell boundary. Its original rooms must stay intact.")
            updates.append((index, len(buildings) if group else None))
        if group:
            buildings.append(group)
    for group in added.values():
        updates.append((None, len(buildings)))
        buildings.append(group)
    _check_overlap(rooms, changed, adjacent)
    return Plan(native, rooms, buildings, remap, updates)


def plans(doc):
    """Rebuild references from installed headers. Caller verifies source hashes first."""
    by_cell = defaultdict(list)
    groups = {}
    ox, oy = doc["origin"]
    for r in doc["rooms"]:
        x, y = r["x"], r["y"]
        pos = ox+x//256, oy+y//256
        ensure(pos == (ox+(x+r["w"]-1)//256, oy+(y+r["h"]-1)//256),
               "Room crosses a cell boundary. Split the rectangle at the boundary.")
        if "group" in r:
            ensure(groups.setdefault(r["group"], pos) == pos, "A building group cannot span multiple cells.")
        by_cell[pos].append(r)
    headers = {}
    def header(pos):
        if pos not in headers:
            path = vanilla.SOURCE/f"{pos[0]}_{pos[1]}.lotheader"
            if not path.is_file():
                return None
            headers[pos] = _header(_Reader(path))
        return headers[pos]

    def adjacent(x, y):
        for i in range(x-1, x+2):
            for j in range(y-1, y+2):
                if (i, j) == (x, y):
                    continue
                other = header((i, j))
                if other:
                    for r in other.rooms:
                        rects = [(a+(i-x)*256, b+(j-y)*256, w, h)
                                 for a, b, w, h in r.rects if _outside((a, b, w, h))]
                        if rects:
                            yield Room(r.name, r.z, rects, [])

    result = {}
    for pos in vanilla.coordinates(doc["origin"], doc["size"]):
        native = header(pos)
        ensure(native is not None, f"Missing source header for {pos}.")
        result[pos] = _plan(doc, pos, native, by_cell[pos], lambda: adjacent(*pos))
    return result


def _describe(cell, index, cx, cy):
    if index is None:
        return []
    result = []
    for i in cell.buildings[index]:
        room = cell.rooms[i]
        info = dict(name=room.name, z=room.z,
                    rects=[[x+cx*256, y+cy*256, w, h] for x, y, w, h in room.rects])
        if room.objects:
            # LOTH stores cell-local marker coordinates. IsoMetaGrid subtracts
            # the room bounds before passing these to the MetaObject constructor.
            left = min(r[0] for r in room.rects)
            top = min(r[1] for r in room.rects)
            info["objects"] = [[kind, x-left, y-top] for kind, x, y in room.objects]
        result.append(info)
    return result


def runtime_plan(doc, folder):
    """Read back only edited buildings in occupied cells, in absolute game coordinates."""
    if "vanilla" not in doc:
        return []
    result = []
    for (cx, cy), plan in plans(doc).items():
        if not plan.source.rooms or not plan.updates:
            continue
        compiled = _header(_Reader(Path(folder)/"lots"/f"{cx}_{cy}.lotheader"))
        ensure(compiled.rooms == plan.rooms and compiled.buildings == plan.buildings,
               "Compiled building metadata disagrees with the edited project.")
        for old, new in plan.updates:
            result.append(dict(before=_describe(plan.source, old, cx, cy),
                               after=_describe(compiled, new, cx, cy)))
    return result
