# SPDX-License-Identifier: MPL-2.0
"""Read optional overlay and damage links from the selected game without running Lua."""
from pathlib import Path
import re

from mapper_paths import GAME


_TABLES = (
    "WallsBrickOverlays", "TileOverlays", "TileOverlaysSmooth",
    "ApplianceOverlays", "CounterOverlays", "FixturesOverlays",
    "FloorStreetOverlays", "FloorTileOverlays", "FloorWoodOverlays",
    "FurnitureOfficeOverlays", "SeatingOverlays", "StorageOverlays",
)
_ITEMS = GAME/"media/lua/server/Items"
SOURCES = (Path(__file__), *(_ITEMS/(name+".lua") for name in _TABLES))
_LIMIT = 512 * 1024

# TileZed writes a single assignment per line. Only accept literal sprite lists.
_ROW = re.compile(
    r'overlayMap\s*\[\s*"(\w+_[0-9]+)"\s*\]\s*=\s*{\s*{\s*'
    r'(?:name\s*=\s*"[^"]*",\s*chance\s*=\s*\d+,\s*usage\s*=\s*"[^"]*",\s*)?'
    r'tiles\s*=\s*{([^{}]*)}\s*}\s*}\s*;?', re.ASCII)
_ID = re.compile(r'"(\w+_[0-9]+|none)"', re.ASCII)
_BROKEN = re.compile(
    r'tiles\s*\[\s*"(\w+_[0-9]+)"\s*]\s*=\s*{\s*'
    r'self\s*=\s*{\s*"(\w+_[0-9]+)"\s*}\s*,\s*'
    r'left\s*=\s*{\s*"(\w+_[0-9]+)"\s*}\s*,\s*'
    r'right\s*=\s*{\s*"(\w+_[0-9]+)"\s*}\s*}\s*;?', re.ASCII)
_BEND = re.compile(
    r'^[ \t]*table\.insert\(\s*tiles\s*,\s*{\s*dir\s*=\s*"[NSWE]"\s*,\s*'
    r'health\s*=\s*\d+\s*,\s*stages\s*=\s*{\s*([^;]*)}\s*\)\s*;', re.M)
_STAGE = re.compile(r'{\s*stage\s*=\s*([0-3])\s*,\s*tiles\s*=\s*{([^{}]*)}\s*}\s*,?\s*')


def _read(path):
    try:
        if not path.is_file() or path.resolve() != path:
            return ""
        with path.open("rb") as source:
            data = source.read(_LIMIT+1)
        if len(data) > _LIMIT:
            return ""
        text = data.decode("utf-8-sig")
    except (OSError, RuntimeError, UnicodeDecodeError):
        return ""
    return re.sub(r"(?:--)?\[(=*)\[.*?(?:\]\1\]|\Z)|--[^\n]*", "", text, flags=re.S)


def _ids(value):
    ids = [_ID.fullmatch(part.strip()) for part in value.rstrip().removesuffix(",").split(",")]
    return [item[1] for item in ids] if all(ids) else []


def _available(catalog, tile):
    name, _, slot = tile.rpartition("_")
    return (name in catalog and slot.isdecimal() and len(slot) <= 6
            and (slot == "0" or not slot.startswith("0")) and int(slot) in catalog[name]["tiles"])


def _links(path):
    for line in _read(path).splitlines():
        match = _ROW.fullmatch(line.strip())
        if match:
            yield match[1], _ids(match[2])


def overlays(catalog):
    """Map base sprites to available decorations, preserving source order and direction."""
    result = {}
    for path in SOURCES[1:]:
        for base, choices in _links(path):
            if _available(catalog, base):
                for tile in choices:
                    if tile != base and _available(catalog, tile):
                        result.setdefault(base, {})[tile] = None
    return {base: list(choices) for base, choices in result.items()}


def _bent(block):
    # Stage 0 is the intact fence. Match positions before filtering absent art.
    # The collapsed rectangle and loose debris follow a different layout.
    stages = []
    pos = 0
    while row := _STAGE.match(block, pos):
        tiles = _ids(row[2])
        if (int(row[1]) != len(stages) or not tiles or "none" in tiles
                or stages and len(tiles) != len(stages[0])):
            return
        stages.append(tiles)
        pos = row.end()
    if not block.startswith("}", pos):
        return
    for i, targets in enumerate(stages[1:], 1):
        for base, target in zip(stages[0], targets):
            yield base, target, f"Bent {i}"


def damage(catalog):
    """Return explicit damage variants. Keep shared targets out of primary sets."""
    result = {}

    def add(base, target, role):
        if base != target and _available(catalog, base) and _available(catalog, target):
            result.setdefault(base, {}).setdefault(target, role)

    for line in _read(_ITEMS/"BrokenFences.lua").splitlines():
        row = _BROKEN.fullmatch(line.strip())
        if row:
            for tile, role in zip(row.groups()[1:], ("Broken", "Left", "Right")):
                add(row[1], tile, role)
    for block in _BEND.findall(_read(_ITEMS/"BentFences.lua")):
        for base, target, role in _bent(block):
            add(base, target, role)
    for sheet, meta in catalog.items():
        for slot, props in meta.get("props", {}).items():
            target = props.get("DamagedSprite")
            if isinstance(target, str):
                add(f"{sheet}_{slot}", target, "Damaged")
    return {base: [[tile, role] for tile, role in variants.items()] for base, variants in result.items()}
