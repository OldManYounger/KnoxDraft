# SPDX-License-Identifier: MPL-2.0
"""Read optional B42 tree hints for the editor. Never write the inferred species to a map."""
from base64 import b64encode
from collections import defaultdict
from io import BytesIO
from pathlib import Path
import re

from PIL import Image

import vanilla
from editor_model import BAD_NAMES


# Only recognize literal entries in the installed WorldGen tables. Names taken
# from Lua are simple identifiers, never paths, expressions or module imports.
_NAME = r"[a-z][a-z0-9_]{0,62}"
_CONFIG = re.compile(r"\{\s*pixel\s*=\s*([0-9]{1,3})\s*,\s*"
                     rf"""biome\s*=\s*["']({_NAME})["']\s*[,}}]""")
_CHOICE = re.compile(rf"{{\s*f\s*=\s*worldgen\.features\.TREE\.({_NAME})\s*,\s*"
                     r"p\s*=\s*((?:[0-9]*\.)?[0-9]+)\s*(?:,\s*)?}")
_SPRITE = re.compile(r"""["'](e_[a-z]{1,48})(?:JUMBO(?:XX?L)?)?(_[0-9]{1,2})_[0-9]{1,4}["']""")


def _read(path: Path, limit: int) -> bytes:
    try:
        if path.is_file() and path.resolve() == path:
            with path.open("rb") as stream:
                data = stream.read(limit + 1)
                if len(data) <= limit:
                    return data
    except (OSError, RuntimeError):
        pass
    return b""


def _lua(path):
    try:
        text = _read(path, 65536).decode("utf-8-sig")
    except UnicodeDecodeError:
        return ""
    return re.sub(r"--\[\[.*?(?:\]\]|\Z)|--[^\n]*", "", text, flags=re.S)


def _table(text, field):
    """Return one table body, keeping nested tables inside their own parent."""
    start = re.search(rf"\b{field}\s*=\s*{{", text)
    if start:
        depth = 1
        for i in range(start.end(), len(text)):
            if text[i] == "{":
                depth += 1
            elif text[i] == "}":
                depth -= 1
                if not depth:
                    return text[start.end():i]
    return ""


def _profiles():
    server = vanilla.GAME / "media/lua/server"
    config = _table(_lua(server / "metazones/BiomeMapConfig.lua"), "biome_map_config")
    worldgen = server / "WorldGen"
    profiles, species = {}, {}
    for raw, biome in _CONFIG.findall(config):
        pixel = int(raw)
        if pixel > 255 or BAD_NAMES.fullmatch(biome) or pixel in profiles:
            continue
        # Bound the number of distinct files even for malformed installations.
        if len(profiles) >= 64:
            break
        profiles[pixel] = weights = defaultdict(float)
        source = _lua(worldgen / "biomes/map" / (biome + ".lua"))
        trees = _table(_table(source, "features"), "TREE")
        for feature, raw_weight in _CHOICE.findall(trees):
            weight = float(raw_weight)
            if not 0 < weight <= 1 or BAD_NAMES.fullmatch(feature):
                continue
            if feature not in species:
                if len(species) >= 128:
                    continue
                source = _lua(worldgen / "features/tree" / (feature + ".lua"))
                sheets = {name + suffix for name, suffix in _SPRITE.findall(_table(source, "main"))}
                species[feature] = sheets.pop() if len(sheets) == 1 else None
            if sheet := species[feature]:
                weights[sheet] += weight
    return {pixel: dict(weights) for pixel, weights in profiles.items() if weights}


def _cell(x, y):
    data = _read(vanilla.SOURCE / "maps" / f"biomemap_{x}_{y}.png", 1024 * 1024)
    if data:
        try:
            with Image.open(BytesIO(data), formats=["PNG"]) as image:
                if image.size == (256, 256):
                    # The file may be indexed. WorldGen uses red, not the palette
                    # index or the green channel used for foraging.
                    red = image.convert("RGB").getchannel("R")
                    return b64encode(red.tobytes()).decode("ascii")
        except (OSError, ValueError, SyntaxError, Image.DecompressionBombError):
            pass
    return None


def preview(origin, size):
    """Return one row-major red plane per requested cell, plus tree-only weights."""
    cells = [_cell(x, y) for x, y in vanilla.coordinates(origin, size)]
    return {"cells": cells, "profiles": _profiles()}
