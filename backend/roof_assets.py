# SPDX-License-Identifier: MPL-2.0
"""Index the installed BuildingEd roof families and compatible B42 details."""
from threading import Lock

from editor_assets import catalog
from editor_variants import CONFIG, _read, _tile
from tile_sets import _FINISH, _HOUSE


# BuildingEd indexes these finishes by sprite rather than by a display name.
# Use its actual links across roof groups. The 30° and standard sheets are
# in different orders, and the shallow pieces can be in either place.
_MATERIAL = {
    "roofs_01_0": "Slate blue shingles", "roofs_01_32": "Dark wood",
    "roofs_02_0": "Brown shingles", "roofs_02_32": "Gray sheet",
    "roofs_03_0": "Bronze panels", "roofs_03_32": "Green panels",
    "roofs_04_0": "Red panels", "roofs_04_32": "White panels",
    "roofs_05_0": "Green shingles", "roofs_05_32": "Sand shingles",
    "roofs_burnt_01_0": "Burnt",
}

# These stock records repeat the 1½ sprite for the 2½ ridge, although
# the matching high pair is present. Each entry starts at the east face.
_HIGH_RIDGE = {
    "roofs_04_0": 70, "roofs_04_32": 102, "roofs_05_0": 70,
    "roofs_05_32": 78, "roofs_burnt_01_0": 70,
}

# The editor supplies slot numbers for these commercial and industrial
# finishes. Descriptive labels make them usable alongside named house walls.
_WALL_NAMES = {
    "location_barn_01_0": "Red barn boards",
    "location_hospitality_sunstarmotel_01_24": "Cream plaster",
    "industry_01_0": "Pale industrial panels",
    "industry_railroad_05_24": "Brown railway panels",
    "industry_railroad_05_8": "Red railway panels",
    "location_restaurant_bar_01_44": "Dark bar panelling",
    "location_restaurant_pie_01_0": "Bright green brick",
    "location_shop_bargNclothes_01_24": "Brown shop panels",
    "location_trailer_01_0": "White trailer siding",
    "walls_burnt_01_0": "Burnt planks",
    "walls_commercial_01_48": "White concrete blocks",
    "walls_commercial_01_96": "Blue-gray concrete",
    "walls_commercial_03_0": "Brown blocks",
    "walls_commercial_03_16": "Sandstone blocks",
    "walls_commercial_03_32": "Charcoal blocks",
    "walls_commercial_03_48": "Gray blocks",
    "walls_exterior_wooden_01_24": "Brown boards",
    "walls_exterior_wooden_01_28": "Weathered boards",
    "walls_exterior_wooden_02_0": "Light boards",
    "walls_interior_house_03_20": "White plaster",
    "walls_interior_house_03_32": "Yellow plaster",
    "walls_logs_0": "Horizontal logs", "walls_logs_52": "Vertical logs",
}

_FLAT_NAMES = {
    "floors_exterior_tilesandstone_01": {
        0: "Sand tiles", 1: "Terracotta hexagons", 2: "Red brick", 3: "Gray tiles",
        4: "Stone slab", 5: "Gray pavers", 6: "Red pavers", 7: "Slate pavers",
    },
    "floors_exterior_street_01": {
        0: "Warm gray concrete", 14: "Light gravel", 16: "Dark gravel",
        17: "Gray gravel", 18: "Solid black",
    },
    "floors_interior_tilesandwood_01": {
        16: "Ivory tile", 17: "Off-white tile", 18: "Dark gray tile",
        24: "Charcoal tile", 40: "Honey planks", 52: "Dark planks",
    },
    "blends_street_01": {0: "Gray asphalt", 32: "Speckled asphalt"},
    "industry_01": {6: "Green metal", 7: "Dark metal plate"},
    "industry_trucks_01": {38: "Olive metal", 39: "Gray metal", 46: "Khaki metal", 47: "Blue metal"},
    "location_hospitality_sunstarmotel_01": {56: "White motel tile"},
    "location_restaurant_diner_01": {41: "Turquoise diner roof"},
    "location_trailer_01": {44: "Tan trailer roof"},
    "location_trailer_02": {28: "Blue trailer roof"},
    "location_shop_fossoil_01": {38: "White service station roof"},
    "location_shop_generic_01": {4: "Cream tile"},
    "carpentry_02": {56: "Rough boards", 57: "Knotty boards", 58: "Weathered boards"},
    "constructedobjects_01": {86: "Worn metal plate"},
}

# First slot of each complete, wall-mounted fascia set. The corner order
# varies, so use FasciaEdge instead of assuming any particular slot order.
_FASCIA = {
    "walls_detailing_01": {28: "White moulding", 24: "Taupe", 32: "Charcoal",
                           36: "Brown", 60: "White panel", 104: "Blue"},
    "industry_01": {24: "Industrial green", 28: "Dark timber"},
    "location_shop_gas2go_01": {40: "Red and yellow band"},
    "location_shop_fossoil_01": {40: "Orange and blue band"},
}


def _accents(valid):
    """Associate stock rake trim and returns with BuildingEd cap roles."""
    trim, returns = {}, {}

    def bind(group, field, slot, thirty=False):
        tile = ("roofs_accents_30_01_" if thirty else "roofs_accents_01_") + str(slot)
        if valid(tile):
            group[field] = tile

    # Slot sequences below are ordered by increasing height on each face.
    for face, rise, fall, peak, toe in (
            ("E", 0, 13, 32, 6), ("S", 16, 29, 40, 22)):
        for i in range(6):
            bind(trim, f"CapSlope30Rise{face}{i+1}", rise+i, True)
            bind(trim, f"CapSlope30Fall{face}{i+1}", fall-i, True)
            bind(trim, f"CapPeak30{face}{i+1}", peak+i, True)
        bind(returns, f"CapSlope30Rise{face}1", toe, True)
        bind(returns, f"CapSlope30Fall{face}1", toe+8, True)
    for i, height in enumerate(("Pt5", "OnePt5", "TwoPt5")):
        bind(trim, f"Peak{height}E", 24+i)
        bind(trim, f"Peak{height}S", 34-i)
        bind(trim, f"CapRiseE{i+1}", 28+i)
        bind(trim, f"CapFallE{i+1}", 36+i)
        bind(trim, f"CapRiseS{i+1}", 14-i)
        bind(trim, f"CapFallS{i+1}", 6-i)
    for i in range(2):
        bind(trim, f"CapShallowRiseE{i+1}", 8+i)
        bind(trim, f"CapShallowFallE{i+1}", 11-i)
        bind(trim, f"CapShallowRiseS{i+1}", i)
        bind(trim, f"CapShallowFallS{i+1}", 3-i)
    plain = {}
    for field, slot in {"S": 45, "E": 22, "NW": 23, "SE": 47,
                        "endE": 20, "endS": 46, "shallowS": 17, "shallowE": 18,
                        "shallowNW": 15, "shallowEndE": 16, "shallowEndS": 19,
                        "highS": 40, "highE": 41, "upperS": 51, "upperE": 50}.items():
        bind(plain, field, slot)
    return dict(trim=trim, returns=returns, plain=plain)


def build(data):
    entries = {c["name"]: c.get("entry", []) for c in _read(CONFIG / "BuildingTiles.txt")["category"]}

    def valid(tile):
        sheet, _, slot = tile.rpartition("_")
        return sheet in data and slot.isdecimal() and int(slot) in data[sheet]["tiles"]

    def pieces(entry):
        return {k: t for k, v in entry.items() if (t := _tile(v)) and valid(t)}

    def label(tile):
        sheet, slot = tile.rsplit("_", 1)
        return f'{data[sheet]["label"]} · {slot}'

    def props(tile):
        sheet, slot = tile.rsplit("_", 1)
        return data[sheet]["props"].get(slot, {})

    flats = {}
    for entry in entries["roof_tops"]:
        tile = pieces(entry).get("West1")
        if tile and "solidfloor" in props(tile):
            sheet, slot = tile.rsplit("_", 1)
            name = _FLAT_NAMES.get(sheet, {}).get(int(slot), label(tile))
            flats[tile] = dict(id=tile, label=name)

    # Some older entries only describe standard slopes. They can supply a
    # missing half-height sprite, but should never replace a complete family.
    groups = {}
    for entry in entries["roof_slopes"]:
        parts = pieces(entry)
        if first := parts.get("SlopeS1"):
            group = groups.setdefault(first, {})
            for key, tile in parts.items():
                group.setdefault(key, tile)

    materials = []
    for first, parts in groups.items():
        pitches = [pitch for pitch, key in (("30", "Slope30S1"), ("standard", "SlopeS1"),
                                            ("shallow", "ShallowSlopeS1")) if key in parts]
        sheet, slot = first.rsplit("_", 1)
        if first in _HIGH_RIDGE:
            for i, face in enumerate(("E", "S")):
                field = "SlopeTwoPt5" + face
                n = str(_HIGH_RIDGE[first]+i)
                tile = f"{sheet}_{n}"
                if (parts.get(field) == parts.get("SlopeOnePt5"+face) and valid(tile)
                        and props(tile).get("RoofGroup") == props(first).get("RoofGroup")
                        and data[sheet]["bounds"][n][3] == 128):
                    parts[field] = tile
        eaves = {}
        for edge, delta in (("S", 6), ("E", 7), ("NW", 20), ("SE", 21)):
            tile = f"{sheet}_{int(slot)+delta}"
            if valid(tile) and "isEave" in props(tile) and props(tile).get("RoofGroup") == props(first).get("RoofGroup"):
                eaves[edge] = tile
        name = _MATERIAL.get(first, label(first))
        flat = None
        for delta, axis in ((22, "E–W"), (23, "N–S")):
            tile = f"{sheet}_{int(slot)+delta}"
            if tile in flats:
                flats[tile]["label"] = f"{name} · {axis}"
                flat = flat or tile
        materials.append(dict(id=first, label=name, pitches=pitches, tiles=parts, flat=flat, eaves=eaves))

    # The gap pair is authoritative even when a wall has an outdated
    # RoofWallStart property. Include its matching doors and windows too.
    walls = {}
    for entry in entries["exterior_walls"]:
        parts = pieces(entry)
        pair = parts.get("West"), parts.get("North")
        walls.setdefault(pair, set()).update(parts.values())
    gables = {}
    for entry in entries["roof_caps"]:
        parts = pieces(entry)
        west, north = parts.get("CapGapE3"), parts.get("CapGapS3")
        first = parts.get("CapRiseE1")
        if not first or not west or not north or first in gables:
            continue
        pitches = [pitch for pitch, key in (("30", "CapSlope30RiseE1"), ("standard", "CapRiseE1"),
                                            ("shallow", "CapShallowRiseE1")) if key in parts]
        name = _FINISH.get(west.removeprefix(_HOUSE)) or _WALL_NAMES.get(west, label(west))
        if "30" not in pitches:
            name += " · standard or shallow" if "shallow" in pitches else " · standard only"
        if any(g["label"] == name for g in gables.values()):
            name += " (alternate)"
        gables[first] = dict(id=first, label=name, pitches=pitches, west=west, north=north, tiles=parts,
                             walls=sorted(walls.get((west, north), set()) | {west, north}))

    fascias = []
    for sheet, starts in _FASCIA.items():
        for start, name in starts.items():
            tiles = {}
            for slot in range(start, start+4):
                tile = f"{sheet}_{slot}"
                if valid(tile) and (edge := props(tile).get("FasciaEdge")):
                    tiles[edge] = tile
            if tiles.keys() >= {"West", "North", "NorthAndWest", "NorthWestCorner"}:
                fascias.append(dict(id=tiles["West"], label=name, tiles=tiles))
    return dict(materials=materials, flats=sorted(flats.values(), key=lambda f: f["label"]), fascias=fascias,
                gables=sorted(gables.values(), key=lambda g: g["label"]), **_accents(valid))


_lock = Lock()
_cached = (None, None)


def palette():
    """Refresh after a local catalog reload. The caller only serializes this result."""
    global _cached
    with _lock:
        data = catalog()
        if _cached[0] is not data:
            _cached = (data, build(data))
        return _cached[1]
