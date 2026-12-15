# SPDX-License-Identifier: MPL-2.0
"""Synthetic oversized tree slots, with no game artwork written to disk."""
from io import BytesIO
from pathlib import Path
from unittest import TestCase
from unittest.mock import Mock, patch

from PIL import Image

import _paths  # noqa: F401
import tree_art


class TreeArtTests(TestCase):
    def test_summer_overlay_and_cache(self):
        sheet = "e_riverbirchJUMBO_1"
        fixture = Image.new("RGBA", (384 * 8, 512 * 2))
        fixture.putpixel((384 + 30, 31), (120, 72, 24, 255))
        fixture.putpixel((384 * 7 + 32, 33), (50, 150, 55, 255))
        path = Mock()
        path.stat.return_value.st_mtime_ns = 1
        path.stat.return_value.st_size = 100
        self.addCleanup(tree_art._png.cache_clear)
        with patch.object(tree_art, "_path", return_value=path), \
                patch.object(Image, "open", return_value=fixture) as opened:
            data = tree_art.sprite(sheet + "_1")
            self.assertEqual(tree_art.sprite(sheet + "_1"), data)
            self.assertEqual(opened.call_count, 1)
        with Image.open(BytesIO(data)) as image:
            self.assertEqual(image.size, (384, 512))
            self.assertEqual(image.getpixel((30, 31)), (120, 72, 24, 255))
            self.assertEqual(image.getpixel((32, 33)), (50, 150, 55, 255))
            self.assertEqual(image.getpixel((0, 0))[3], 0)

    def test_complete_slots_keep_only_the_requested_art(self):
        for sheet, width, height, index in (
            ("e_virginiapineJUMBO_1", 384, 512, 0),
            ("e_redmapleJUMBOXL_1", 640, 768, 1),
            ("e_redmapleJUMBOXXL_1", 896, 1024, 0),
            ("e_stumps_JUMBOXL", 128, 256, 11),
        ):
            with self.subTest(sheet=sheet), Image.new("RGBA", (8 * width, height * (index // 8 + 1))) as source:
                source.putpixel((index % 8 * width, index // 8 * height), (20, 45, 32, 255))
                source.putpixel((7 * width, 0), (255, 0, 0, 255))
                data = tree_art._extract(sheet, index, source)
                with Image.open(BytesIO(data)) as tile:
                    self.assertEqual(tile.size, (width, height))
                    self.assertEqual(tile.getpixel((0, 0)), (20, 45, 32, 255))
                for bad in (2, 112):
                    with self.assertRaises(ValueError):
                        tree_art._extract(sheet, bad, source)

    def test_rejects_custom_names_and_paths(self):
        with patch.object(tree_art, "_path", side_effect=AssertionError("unexpected lookup")):
            for bad in (None, "", "../e_virginiapineJUMBO_1_0", "e_fakeJUMBO_1_1",
                        "e_redmapleJUMBO_1_0.png", "e_redmapleJUMBO_1_-1",
                        "e_redmapleJUMBO_1_01", "e_stumps_JUMBOXL_1000"):
                with self.assertRaises(ValueError):
                    tree_art.sprite(bad)

    def test_missing_and_redirected_packs(self):
        with patch.object(tree_art.editor_assets, "SHEETS", Path.cwd() / "absent-tree-test-pack"):
            self.assertEqual(tree_art.inventory(), [])
            with self.assertRaises(FileNotFoundError):
                tree_art.sprite("e_redmapleJUMBOXL_1_0")
        root = Path.cwd()
        with patch.object(tree_art.editor_assets, "SHEETS", root), \
                patch.object(Path, "resolve", autospec=True, return_value=root), \
                patch.object(Path, "is_file", return_value=True):
            with self.assertRaises(FileNotFoundError):
                tree_art.sprite("e_stumps_JUMBOXL_11")
