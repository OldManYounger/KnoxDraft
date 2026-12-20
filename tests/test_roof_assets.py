# SPDX-License-Identifier: MPL-2.0
"""Verify BuildingEd's roof families against the locally indexed artwork."""
from unittest import TestCase

import _paths  # noqa: F401
from editor_assets import catalog
from roof_assets import build, palette


class RoofAssetsTests(TestCase):
    @classmethod
    def setUpClass(cls):
        cls.data = catalog()
        cls.p = palette()

    def test_all_palette_ids_reference_local_artwork(self):
        self.assertIs(self.p, palette())
        ids = set()
        for name in ("materials", "flats", "fascias", "gables"):
            group = self.p[name]
            self.assertEqual(len(group), len({f["id"] for f in group}))
            for f in group:
                ids.add(f["id"])
                ids.update(f.get("tiles", {}).values())
                ids.update(f.get("eaves", {}).values())
                ids.update(f.get("walls", []))
        for name in ("trim", "returns", "plain"):
            ids.update(self.p[name].values())
        for tile in ids:
            sheet, n = tile.rsplit("_", 1)
            self.assertIn(int(n), self.data[sheet]["tiles"], tile)
            self.assertIn(n, self.data[sheet]["bounds"], tile)

    def test_materials_and_compatible_eaves(self):
        families = {m["id"]: m for m in self.p["materials"]}
        self.assertGreaterEqual(len(families), 11)
        self.assertEqual(families["roofs_03_32"]["tiles"]["Slope30E2"], "roofs_30_08_12")
        self.assertEqual(families["roofs_03_32"]["tiles"]["SlopeTwoPt5E"], "roofs_03_102")
        self.assertEqual(families["roofs_01_32"]["tiles"]["ShallowSlopeS1"], "roofs_shallow_01_127")
        self.assertEqual(families["roofs_01_0"]["flat"], "roofs_01_22")
        flats = {f["id"] for f in self.p["flats"]}
        for f in families.values():
            self.assertEqual(f["pitches"], ["30", "standard", "shallow"])
            self.assertEqual(len([k for k in f["tiles"] if "30" in k]), 90)
            for face in ("E", "S"):
                ridge = f["tiles"]["SlopeTwoPt5"+face]
                self.assertNotEqual(ridge, f["tiles"]["SlopeOnePt5"+face])
                sheet, slot = ridge.rsplit("_", 1)
                self.assertLessEqual(self.data[sheet]["bounds"][slot][3], 128)
            self.assertIn(f["flat"], flats)
            self.assertEqual(set(f["eaves"]), {"E", "S", "NW", "SE"})
            for tile in f["eaves"].values():
                sheet, n = tile.rsplit("_", 1)
                self.assertIn("isEave", self.data[sheet]["props"][n])
        for tile in flats:
            sheet, n = tile.rsplit("_", 1)
            self.assertIn("solidfloor", self.data[sheet]["props"][n])

    def test_gable_openings_trim_directions_and_fascia_corners(self):
        brick = next(g for g in self.p["gables"] if g["west"] == "walls_exterior_house_01_4")
        self.assertIn("walls_exterior_house_01_12", brick["walls"])
        self.assertNotIn("walls_exterior_house_01_0", brick["walls"])
        self.assertEqual(brick["tiles"]["CapSlope30RiseE1"], "walls_exterior_roofs_30_01_48")
        self.assertEqual(set(self.p["trim"]), {k for k in brick["tiles"] if not k.startswith("CapGap")})
        self.assertEqual(self.p["trim"]["CapSlope30FallE1"], "roofs_accents_30_01_13")
        self.assertEqual(self.p["returns"]["CapSlope30FallE1"], "roofs_accents_30_01_14")
        self.assertEqual(self.p["trim"]["PeakOnePt5S"], "roofs_accents_01_33")
        self.assertEqual(self.p["trim"]["CapShallowRiseS1"], "roofs_accents_01_0")
        self.assertEqual(self.p["fascias"][0]["tiles"]["NorthWestCorner"], "walls_detailing_01_28")
        for f in self.p["fascias"]:
            self.assertEqual(set(f["tiles"]), {"West", "North", "NorthAndWest", "NorthWestCorner"})
            for edge, tile in f["tiles"].items():
                sheet, n = tile.rsplit("_", 1)
                self.assertEqual(self.data[sheet]["props"][n]["FasciaEdge"], edge)

    def test_missing_accent_sheet_does_not_invent_artwork(self):
        partial = self.data.copy()
        del partial["roofs_accents_30_01"]
        index = build(partial)
        self.assertFalse(index["returns"])
        self.assertNotIn("CapPeak30S1", index["trim"])
        self.assertIn("CapRiseS2", index["trim"])
