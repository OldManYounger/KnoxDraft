# SPDX-License-Identifier: MPL-2.0
"""Tiny fake Workshop tree for atlas and custom-sheet tests. No subscriptions needed."""
from contextlib import contextmanager
from pathlib import Path
from struct import pack
from tempfile import TemporaryDirectory
from unittest.mock import patch

import _paths  # noqa: F401
import atlas


@contextmanager
def temporary_workshop():
    with TemporaryDirectory() as tmp:
        workshop = Path(tmp).resolve()
        for number, ident in enumerate(("ZMTestOverlap", "ZMTestTiles"), 1):
            directory = workshop/str(number)/"mods"/ident/"42"
            maps = directory/"media/maps/Example"
            maps.mkdir(parents=True)
            (maps/"24_42.lotheader").touch()
            lines = [f"id={ident}", f"name={ident}"]
            if ident == "ZMTestTiles":
                lines.append("tiledef=test 512")
                # One tdef v1 sheet, eight unannotated sprites.
                (directory/"media/test.tiles").write_bytes(
                    pack("<4sII", b"tdef", 1, 1) + b"test_sheet_1\ntest_sheet_1.png\n" +
                    pack("<4I", 8, 1, 0, 8) + bytes(8*4))
            (directory/"mod.info").write_text("\n".join(lines)+"\n", encoding="utf-8")
        with patch.object(atlas, "WORKSHOP", workshop):
            atlas.inventory.cache_clear()
            try:
                yield workshop
            finally:
                atlas.inventory.cache_clear()
