# SPDX-License-Identifier: MPL-2.0
"""Check associations against locally installed BuildingEd records and B42 sprites."""
from collections import defaultdict
from unittest import TestCase

import _paths  # noqa: F401
from editor_assets import catalog
from tile_sets import build


HOUSE = "walls_exterior_house_"
LOW = HOUSE+"low_01"
ROOF = "walls_exterior_roofs_"


def ids(sheet, slots):
    return {f"{sheet}_{i}" for i in slots}


def pieces(group):
    return {tile: (section, role) for tile, section, role in group["pieces"]}


class TileSetTests(TestCase):
    @classmethod
    def setUpClass(cls):
        cls.catalog = catalog()
        cls.index = build(cls.catalog)
        cls.by_tile = defaultdict(list)
        for group in cls.index["groups"]:
            for tile in pieces(group):
                cls.by_tile[tile].append(group)

    def one(self, tile, kind):
        groups = [g for g in self.by_tile[tile] if g["kind"] == kind]
        self.assertEqual(len(groups), 1, tile)
        return groups[0]

    def test_brick_matches_wall_openings_and_other_sheets_in_both_directions(self):
        group = self.one(HOUSE+"01_0", "wall")
        self.assertIn("brick", group["name"].lower())
        self.assertIn("exterior", group["tags"])
        parts = pieces(group)
        for tile, section in (
            ("01_1", "Walls & corners"), ("01_2", "Walls & corners"),
            ("01_8", "Window openings"), ("01_11", "Doorways"),
            ("05_0", "Window shapes"), ("05_31", "Window shapes"),
            ("04_2", "Wide windows"), ("03_3", "Arches"),
        ):
            self.assertEqual(parts[HOUSE+tile][0], section)
            self.assertIs(self.one(HOUSE+tile, "wall"), group)
        self.assertTrue(set(parts).isdisjoint(pieces(self.one(HOUSE+"01_4", "wall"))))

    def test_gables_follow_cap_gaps_even_when_a_sprite_property_is_stale(self):
        blue = self.one(HOUSE+"01_0", "wall")
        for suffix in ("01_0", "01_48", "30_01_0"):
            self.assertIs(self.one(ROOF+suffix, "wall"), blue)
        self.assertIs(self.one(ROOF+"30_01_48", "wall"), self.one(HOUSE+"01_4", "wall"))
        weathered = self.one(HOUSE+"01_20", "wall")
        self.assertIn(ROOF+"01_72", pieces(weathered))
        self.assertNotIn(ROOF+"01_24", pieces(weathered))
        self.assertIn(ROOF+"09_80", pieces(self.one(HOUSE+"02_64", "wall")))

    def test_low_sheet_covers_eleven_distinct_finishes(self):
        anchors = ("01_0", "01_4", "01_16", "01_52", "02_16", "02_36",
                   "02_48", "02_52", "02_64", "02_84", "02_96")
        seen = set()
        for anchor in anchors:
            group = self.one(HOUSE+anchor, "wall")
            low = {tile for tile in pieces(group) if tile.startswith(LOW+"_")}
            self.assertEqual(len(low), 12, anchor)
            self.assertTrue(low.isdisjoint(seen))
            for tile in low:
                self.assertIs(self.one(tile, "wall"), group)
            seen.update(low)
        self.assertEqual(seen, ids(LOW, self.catalog[LOW]["tiles"]))
        self.assertIs(self.one(LOW+"_19", "wall"), self.one(HOUSE+"01_0", "wall"))
        self.assertIs(self.one(LOW+"_28", "wall"), self.one(HOUSE+"01_52", "wall"))
        self.assertIs(self.one(LOW+"_139", "wall"), self.one(HOUSE+"02_96", "wall"))

    def test_shared_trim_gable_or_window_never_combines_two_finishes(self):
        self.assertEqual(set(pieces(self.one("walls_detailing_01_24", "trim"))),
                         ids("walls_detailing_01", range(24, 28)))
        for shared, a, b in (
            ("walls_detailing_01_20", "walls_detailing_01_5", "walls_detailing_01_13"),
            (ROOF+"30_08_0", "location_restaurant_pie_01_0", HOUSE+"02_52"),
            (HOUSE+"13_0", "location_barn_01_0", "walls_exterior_wooden_01_0"),
        ):
            with self.subTest(shared=shared):
                self.assertTrue(any(shared in pieces(g) for g in self.by_tile[a]))
                self.assertTrue(any(shared in pieces(g) for g in self.by_tile[b]))
                self.assertFalse(any(b in pieces(g) for g in self.by_tile[a]))

    def test_window_states_and_double_door_halves(self):
        window = pieces(self.one("fixtures_windows_01_0", "windows"))
        self.assertEqual(set(window), ids("fixtures_windows_01", range(8)))
        self.assertIn("Smashed", window["fixtures_windows_01_5"][1])
        for slot in (40, 48, 56):
            doors = pieces(self.one(f"fixtures_doors_02_{slot}", "doors"))
            self.assertEqual(set(doors), ids("fixtures_doors_02", range(slot, slot+8)))
            self.assertEqual(doors[f"fixtures_doors_02_{slot+4}"], ("Double doors", "W part 2"))
            self.assertEqual(doors[f"fixtures_doors_02_{slot+6}"][0], "Open artwork")
        frames = pieces(self.one("fixtures_doors_frames_01_24", "door_frames"))
        self.assertEqual(set(frames), ids("fixtures_doors_frames_01", range(24, 28)))
        self.assertEqual(frames["fixtures_doors_frames_01_24"][1], "W part 2")
        self.assertEqual(frames["fixtures_doors_frames_01_25"][1], "W part 1")

    def test_cupboards_and_floors_offer_labeled_alternatives(self):
        lower,upper="fixtures_counters_01_35","fixtures_counters_01_31"
        finish=self.one(lower,"finish")
        self.assertIn(upper,pieces(finish))
        self.assertNotIn(upper,pieces(self.one(lower,"furniture")))
        self.assertNotIn("fixtures_counters_01_19",pieces(finish))
        carpet=pieces(self.one("floors_interior_carpet_01_0","floor"))
        self.assertIn("floors_interior_carpet_01_1",carpet)
        self.assertNotIn("floors_interior_carpet_01_32",carpet)

    def test_unavailable_artwork_and_duplicate_sets_are_filtered(self):
        sheet = HOUSE+"01"
        reduced = build({sheet: {**self.catalog[sheet], "tiles": [0, 1, 10]}})
        self.assertEqual([set(pieces(g)) for g in reduced["groups"]], [ids(sheet, [0, 1, 10])])
        self.assertEqual(reduced["overlays"], {})
        valid = {f"{name}_{n}" for name, meta in self.catalog.items() for n in meta["tiles"]}
        seen = set()
        for group in self.index["groups"]:
            members = frozenset(pieces(group))
            self.assertFalse(members-valid)
            self.assertGreater(len(members), 1)
            self.assertEqual(len(members), len(group["pieces"]))
            self.assertNotIn(members, seen)
            seen.add(members)
