# SPDX-License-Identifier: MPL-2.0
"""Synthetic biome tables and images. No game data is copied into the fixtures."""
from base64 import b64decode
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest import TestCase
from unittest.mock import patch

from PIL import Image

import _paths  # noqa: F401
import tree_biomes as trees


class TreeBiomesTests(TestCase):
    def setUp(self):
        game = Path(self.enterContext(TemporaryDirectory())).resolve()
        self.enterContext(patch.object(trees.vanilla, "GAME", game))
        self.enterContext(patch.object(trees.vanilla, "SOURCE", game / "cell"))
        server = game / "media/lua/server"
        self.config = server / "metazones/BiomeMapConfig.lua"
        self.biomes = server / "WorldGen/biomes/map"
        self.features = server / "WorldGen/features/tree"
        self.maps = game / "cell/maps"
        for folder in (self.maps, self.biomes, self.features, self.config.parent):
            folder.mkdir(parents=True)

    def test_palette_and_rgb_planes_in_cell_order(self):
        indexed = Image.new("P", (256, 256))
        indexed.putpalette([8, 17, 19, 92, 3, 5])
        indexed.putpixel((4, 12), 1)
        indexed.save(self.maps / "biomemap_39_37.png")
        Image.new("RGB", (256, 256), (71, 8, 19)).save(self.maps / "biomemap_39_38.png")
        (self.maps / "biomemap_40_38.png").write_bytes(b"broken")
        result = trees.preview([39, 37], [2, 2])
        a, b, c, d = result["cells"]
        red = b64decode(a, validate=True)
        self.assertEqual(len(red), 65536)
        self.assertEqual(red[12*256+4], 92)
        self.assertEqual(red.count(8), 65535)
        self.assertEqual(b64decode(c, validate=True), bytes([71])*65536)
        self.assertEqual((b, d, result["profiles"]), (None, None, {}))

    def test_tree_weights_are_aggregated_by_the_installed_sprite(self):
        self.config.write_text("""biome_map_config = {
            -- {pixel=55, biome="grove"},
            {pixel=72, biome="grove", zone="Test"},
            {pixel=73, biome="missing"},
            {pixel=76, biome="$random"},
            {pixel=79, biome="../other"}
        }""")
        (self.biomes / "grove.lua").write_text("""local grove = {features = {
            TREE = {
                {f=worldgen.features.TREE.large, p=0.25},
                {f=worldgen.features.TREE.huge, p=0.125},
                {f=worldgen.features.TREE.small, p=0.5},
                {f=worldgen.features.BUSH.shrub, p=0.1},
                {f=worldgen.features.TREE.missing, p=0.025},
                {f=worldgen.features.TREE.large, p=-1},
                {f=worldgen.features.TREE.huge, p=2},
                {f=worldgen.features.TREE.small, p=math.random()},
                --[[ {f=worldgen.features.TREE.huge, p=1}, ]]
            },
            BUSH = {{f=worldgen.features.TREE.large, p=1}}
        }}""")
        for name, sprite in (("large", "e_alphaJUMBO_1_0"), ("huge", "e_alphaJUMBOXXL_1_2"),
                             ("small", "e_beta_1_3"), ("shrub", "e_other_1_0")):
            (self.features / (name + ".lua")).write_text('local x = {main = {{"' + sprite + '"}}}')
        result = trees.preview([0, 0], [1, 1])
        self.assertEqual(result["profiles"], {72: {"e_alpha_1": 0.375, "e_beta_1": 0.5}})
        self.assertEqual(result["cells"], [None])

    def test_unsupported_sources_and_bounds(self):
        self.assertEqual(trees._lua(self.config), "")
        self.config.write_bytes(b"x"*65537)
        self.assertEqual(trees._lua(self.config), "")
        Image.new("RGB", (128, 128)).save(self.maps / "biomemap_0_0.png")
        self.assertEqual(trees.preview([0, 0], [1, 1]), {"cells": [None], "profiles": {}})
        with self.assertRaises(ValueError):
            trees.preview([0, 0], [5, 1])
        with self.assertRaises(ValueError):
            trees.preview([-1, 0], [1, 1])
