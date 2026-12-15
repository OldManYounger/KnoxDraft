# SPDX-License-Identifier: MPL-2.0
"""Check the local catalog against the B42 mapping inputs used by Alder Rest."""
import json
import tempfile
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from unittest import TestCase
from unittest.mock import patch

from PIL import Image

import _paths  # noqa: F401
import editor_assets as assets


class EditorAssetsTest(TestCase):
    @classmethod
    def setUpClass(cls):
        cls.data = assets.catalog()

    def test_known_properties_and_patch(self):
        # Original game properties and supplemental audio patch share one record.
        oven = self.data["appliances_cooking_01"]["props"]["0"]
        self.assertEqual(oven["CustomName"], "Oven")
        self.assertEqual(oven["ContainerOpenSound"], "StoveDoorOpen")
        self.assertEqual(oven["solidtrans"], "")
        self.assertIn("doorN", self.data["fixtures_doors_02"]["props"]["5"])
        self.assertEqual(self.data["blends_natural_01"]["props"]["37"]["FloorMaterial"],
                         "Grass_Medium")
        self.assertEqual(self.data["e_redmaple_1"]["props"]["3"]["tree"], "4")

    def test_sheet_geometry_and_transparent_holes(self):
        self.assertGreater(len(self.data), 400)
        for name, row in self.data.items():
            self.assertTrue(row["category"] and row["label"], name)
            self.assertEqual(row["width"], 1024)
            self.assertEqual(row["height"] % 256, 0)
            self.assertEqual(row["tiles"], sorted(map(int, row["bounds"])))
            self.assertLess(max(row["tiles"]), row["height"] // 256 * 8)
            self.assertLessEqual(row["props"].keys(), row["bounds"].keys())
        row = self.data["fencing_01"]
        self.assertNotIn(14, row["tiles"])
        self.assertIn(16, row["tiles"])
        self.assertEqual(row["bounds"]["5"], [60,118,124,220])

    def test_properties_are_optional_on_defined_sheets(self):
        self.assertTrue(self.data["books&misc_01"]["defined"])
        self.assertEqual(self.data["books&misc_01"]["props"], {})
        self.assertFalse(self.data["Smoke_01"]["defined"])

    def test_exact_sheet_lookup(self):
        self.assertEqual(assets.sheet_path("fixtures_overlay_counters_01").parent.name,
                         "Tiles2x.pack")
        self.assertEqual(assets.sheet_path("books&misc_01").name, "books&misc_01.png")
        for bad in ("", "../fixtures_doors_02", "fixtures_doors_02.png",
                    r"C:\Windows\win.ini", "e_redmapleJUMBOXL_1", "Rain_00"):
            for lookup in (assets.sheet_path, assets.thumbnail_path):
                with self.assertRaises(KeyError):
                    lookup(bad)

    def test_cached_index(self):
        assets._load.cache_clear()
        with patch.object(assets, "_build", side_effect=AssertionError("unnecessary rescan")):
            self.assertEqual(assets.catalog(), self.data)
        self.assertIs(assets.catalog(), assets.catalog())
        self.assertEqual(json.loads(json.dumps(self.data["fencing_01"])), self.data["fencing_01"])

    def test_lazy_preview_concurrency(self):
        name = "fencing_01"
        with tempfile.TemporaryDirectory(dir=assets.CACHE) as tmp, patch.object(assets, "CACHE", Path(tmp)):
            with ThreadPoolExecutor(max_workers=4) as pool:
                paths = list(pool.map(assets.thumbnail_path, [name]*8))
            self.assertEqual(list(Path(tmp).iterdir()), [paths[0]])
            self.assertEqual(len(set(paths)), 1)
            with Image.open(paths[0]) as img:
                self.assertEqual(img.size, (512, self.data[name]["height"]//2))
                self.assertIsNone(img.crop((384,128,448,256)).getbbox())  # ID 14
                self.assertIsNotNone(img.crop((0,256,64,384)).getbbox())  # ID 16
                img.load()

    def test_reject_invalid_definition(self):
        with tempfile.TemporaryDirectory(dir=assets.CACHE) as tmp:
            path = Path(tmp) / "bad.tiles"
            for data in (b"bad!", b"tdef\x01\0\0\0\x01\0\0\0missing newline",
                         b"tdef\x01\0\0\0\0\0\0\0trailing data"):
                path.write_bytes(data)
                with self.assertRaises(ValueError):
                    list(assets._definitions(path))
