# SPDX-License-Identifier: MPL-2.0
"""Read individual oversized B42 trees for the local map preview."""
from functools import lru_cache
from io import BytesIO
import re
from threading import Lock

from PIL import Image

import editor_assets


# Only stock tree names in the two oversized packs are available here. These
# slots are larger than normal tiles and must stay out of the paint catalog.
_SPECIES = (
    "americanholly", "americanlinden", "canadianhemlock", "carolinasilverbell",
    "cockspurhawthorn", "dogwood", "easternredbud", "redmaple", "riverbirch",
    "virginiapine", "yellowwood",
)
_BIG = "JumboTreesBigs2x.pack"
_SHEETS = {
    f"e_{species}JUMBO{suffix}_1": layout
    for species in _SPECIES
    for suffix, layout in (
        ("", ("JumboTrees2x.pack", 384, 512, 2)),
        ("XL", (_BIG, 640, 768, 3)),
        ("XXL", (_BIG, 896, 1024, 3)),
    )
}
_SHEETS.update({f"e_stumps_JUMBO{suffix}": (_BIG, 128, 256, 14) for suffix in ("XL", "XXL")})
_ID = re.compile(r"([a-zA-Z0-9_]{1,40})_(0|[1-9][0-9]{0,2})")
_DECODE = Lock()


def _path(sheet):
    pack = _SHEETS[sheet][0]
    path = editor_assets.SHEETS.resolve() / pack / (sheet + ".png")
    if path.resolve() != path or not path.is_file():
        raise FileNotFoundError("Missing local tree artwork.")
    return path


def _geometry(sheet, image):
    _, width, height, max_rows = _SHEETS[sheet]
    rows, remainder = divmod(image.height, height)
    if image.width != width * 8 or remainder or not 1 <= rows <= max_rows:
        raise ValueError("Unexpected tree sheet dimensions.")
    return width, height, rows


def inventory():
    """List available stock sheets without decoding their pixel data."""
    names = []
    for sheet in sorted(_SHEETS):
        try:
            with Image.open(_path(sheet), formats=("PNG",)) as image:
                _geometry(sheet, image)
            names.append(sheet)
        except (OSError, ValueError, Image.DecompressionBombError):
            continue
    return names


def _extract(sheet, index, image):
    width, height, rows = _geometry(sheet, image)
    if not 0 <= index < rows * 8:
        raise ValueError("Tree slot is outside the sheet.")

    def slot(n):
        x, y = n % 8 * width, n // 8 * height
        return image.crop((x, y, x + width, y + height)).convert("RGBA")

    tile = slot(index)
    # Ordinary deciduous JUMBO sheets separate summer leaves from the trunk.
    # Their evergreen counterparts have a single row. XL and XXL are complete.
    if sheet.endswith("JUMBO_1") and rows == 2 and index in (0, 1):
        tile.alpha_composite(slot(index + 6))
    if not tile.getbbox():
        raise ValueError("Empty tree slot.")
    out = BytesIO()
    tile.save(out, format="PNG", compress_level=2)
    return out.getvalue()


@lru_cache(maxsize=64)
def _png(path, sheet, index, mtime_ns, size):
    try:
        with Image.open(path, formats=("PNG",)) as image:
            return _extract(sheet, index, image)
    except (OSError, Image.DecompressionBombError) as exc:
        raise ValueError("Cannot read local tree artwork.") from exc


def sprite(sprite_id):
    """Return one transparent PNG at the native slot size, never the whole sheet."""
    match = _ID.fullmatch(sprite_id) if isinstance(sprite_id, str) else None
    if not match or match[1] not in _SHEETS:
        raise ValueError("Invalid tree sprite ID.")
    sheet, index = match[1], int(match[2])
    path = _path(sheet)
    stamp = path.stat()
    # One XXL sheet takes 84 MiB decoded. Serialize misses, cache only encoded
    # slots, and include the file stamp so replacing local art invalidates it.
    with _DECODE:
        return _png(path, sheet, index, stamp.st_mtime_ns, stamp.st_size)
