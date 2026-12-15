# SPDX-License-Identifier: MPL-2.0
"""Check secondary overlay and damage links with fixtures and installed B42 data."""
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest import TestCase
from unittest.mock import patch

import _paths  # noqa: F401
import facade_sets


class OverlayTests(TestCase):
    def setUp(self):
        root = Path(self.enterContext(TemporaryDirectory())).resolve()
        self.first = root/"WallsBrickOverlays.lua"
        self.second = root/"TileOverlays.lua"
        self.enterContext(patch.object(facade_sets, "SOURCES", (Path(__file__), self.first, self.second)))
        self.catalog = {"wall": {"tiles": [0, 1]}, "finish": {"tiles": [0, 1, 2]}}

    def test_available_only_and_stable_across_tables(self):
        self.first.write_text('''
            overlayMap["wall_0"] = {{ name = "other", chance = 5, usage = "", tiles = {"finish_2", "none", "finish_0", "finish_2"} }}
            overlayMap["wall_1"] = {{tiles={"finish_1","wall_1","missing_0","finish_8","finish_00"}}}
            overlayMap["wall_8"] = {{tiles={"finish_2"}}}
        ''', encoding="utf-8-sig")
        self.second.write_text('overlayMap["wall_0"]={{tiles={"finish_1","finish_0",}}}')
        self.assertEqual(facade_sets.overlays(self.catalog), {
            "wall_0": ["finish_2", "finish_0", "finish_1"], "wall_1": ["finish_1"],
        })

    def test_comments_and_nonliteral_assignments_are_ignored(self):
        self.first.write_text('''
            -- overlayMap["wall_0"] = {{tiles={"finish_1"}}}
            --[=[
            overlayMap["wall_0"] = {{tiles={"finish_1"}}}
            ]=]
            local note = [[
            overlayMap["wall_0"] = {{tiles={"finish_1"}}}
            ]]
            overlayMap["wall_1"] = {{tiles={"finish_1", choose()}}}
            overlayMap["wall_1"] = {{tiles={"finish_2"}}} -- valid
            overlayMap["wall_0"] = {{tiles={"finish_0"
        ''')
        self.assertEqual(facade_sets.overlays(self.catalog), {"wall_1": ["finish_2"]})

    def test_absent_or_unreadable_optional_data(self):
        self.assertEqual(facade_sets.overlays(self.catalog), {})
        self.first.write_bytes(b"\xff")
        self.second.write_text('overlayMap["wall_0"]={{tiles={"finish_1"}}}' + " "*facade_sets._LIMIT)
        self.assertEqual(facade_sets.overlays(self.catalog), {})


class DamageTests(TestCase):
    def setUp(self):
        root = Path(self.enterContext(TemporaryDirectory())).resolve()
        self.enterContext(patch.object(facade_sets, "_ITEMS", root))
        self.broken = root/"BrokenFences.lua"
        self.bent = root/"BentFences.lua"
        self.catalog = {"fence": {"tiles": [0, 1]}, "damaged": {"tiles": [0, 1, 2, 3, 4]}}

    def test_direct_links_are_optional_and_must_have_artwork(self):
        self.catalog["fence"]["props"] = {
            "0": {"DamagedSprite": "damaged_4"},
            "1": {"DamagedSprite": "damaged_unknown"},
            "2": {"DamagedSprite": "damaged_0"},
        }
        self.assertEqual(facade_sets.damage(self.catalog), {"fence_0": [["damaged_4", "Damaged"]]})

    def test_bent_positions_survive_missing_art_and_preserve_broken_roles(self):
        self.broken.write_text('''
            tiles["fence_0"] = { self = {"damaged_1"}, left = {"damaged_0"}, right = {"damaged_8"} }
            -- tiles["fence_1"] = { self = {"damaged_1"}, left = {"damaged_0"}, right = {"damaged_4"} }
            debris["fence_1"] = { north = {"damaged_0"} }
        ''')
        self.bent.write_text('''
            table.insert(tiles, {
                dir = "N", health = 100,
                stages = {{stage = 0, tiles = {"fence_0","fence_1","fence_0"}},
                          {stage = 1, tiles = {"damaged_8","damaged_2","damaged_3"}},
                          {stage = 2, tiles = {"damaged_1","damaged_4","damaged_1"}}},
                collapsed = {"damaged_4", "damaged_0", "damaged_2"},
            });
        ''')
        self.assertEqual(facade_sets.damage(self.catalog), {
            "fence_0": [["damaged_1", "Broken"], ["damaged_0", "Left"], ["damaged_3", "Bent 1"]],
            "fence_1": [["damaged_2", "Bent 1"], ["damaged_4", "Bent 2"]],
        })

    def test_malformed_or_dynamic_stages_are_never_guessed(self):
        for row in ('{stage=1, tiles={"damaged_0"}}',
                    '{stage=2, tiles={"damaged_0","damaged_1"}}',
                    '{stage=1, tiles={"damaged_0",choose()}}'):
            with self.subTest(row=row):
                self.bent.write_text('table.insert(tiles, { dir="E", health=100, stages={'
                                     '{stage=0, tiles={"fence_0","fence_1"}},' + row + '}});')
                self.assertEqual(facade_sets.damage(self.catalog), {})


class InstalledOverlays(TestCase):
    def test_fence_damage_and_explicit_tile_properties(self):
        from editor_assets import catalog

        links = facade_sets.damage(catalog())
        self.assertIn(["fencing_damaged_01_1", "Broken"], links["fencing_01_1"])
        self.assertNotIn("carpentry_02_42", links)
        wire = dict(links["fencing_01_56"])
        self.assertEqual(wire["fencing_damaged_02_0"], "Bent 1")
        self.assertEqual(wire["fencing_damaged_02_64"], "Bent 2")
        self.assertNotIn("fencing_damaged_02_1", wire)
        self.assertIn(["damaged_objects_01_12", "Damaged"], links["trashcontainers_01_0"])
        for rows in links.values():
            self.assertEqual(len(rows), len(dict(rows)))

    def test_different_masonry_styles_and_nonwall_overlays(self):
        from editor_assets import catalog

        links = facade_sets.overlays(catalog())
        light = links["walls_exterior_house_01_0"]
        dark = links["walls_exterior_house_01_4"]
        self.assertIn("walls_house_brick_LIGHT_01_0", light)
        self.assertIn("walls_house_brick_LIGHT_01_MIRRORED_0", light)
        self.assertNotIn("walls_house_brick_01_0", light)
        self.assertIn("walls_house_brick_01_0", dark)
        self.assertIn("walls_house_stone_01_0", links["walls_exterior_house_02_0"])
        self.assertIn("walls_house_smooth_01_0", links["walls_garage_01_32"])
        self.assertIn("fixtures_overlay_counters_01_1", links["fixtures_counters_01_1"])
