# SPDX-License-Identifier: MPL-2.0
"""Native tree markers, biome precedence and editable forest sources."""
from copy import deepcopy
from io import BytesIO
import os
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest import TestCase, skipUnless
from zipfile import ZipFile

from PIL import Image

import _paths  # noqa: F401
from cell_reader import read_cell
from editor_assets import catalog
from editor_export import build
from editor_interchange import export_project, import_project
from editor_model import ROOT, TREE_MARKERS, check, validate
from map_features import foliage_masks, write_features
from vanilla import SOURCE, import_cells, verify_source


def project():
    return dict(version=1, name="Test Grove", id="Grove", origin=[900,900], size=[1,1],
                ground="blends_natural_01_32", spawn=[128,128,0], rooms=[], roads=[], parking=[],
                heat={}, layers={"0_Vegetation":{"5,6":"jumbo_tree_01_0", "6,7":"vegetation_trees_01_11"}},
                proceduralTrees={"5,6":230,"6,7":217})


class ProceduralTrees(TestCase):
    def setUp(self):
        tmp = TemporaryDirectory(dir=ROOT/"build")
        self.addCleanup(tmp.cleanup)
        self.folder = Path(tmp.name)

    def errors(self, doc):
        return [i["message"] for i in validate(doc,catalog()) if i["level"]=="error"]

    def test_only_matching_ground_markers_and_forest_biomes(self):
        doc = project()
        self.assertFalse(self.errors(doc))
        for bad in (None, [], {"5,6":True}, {"5,6":"230"}, {"5,6":64}, {"6,8":217}):
            with self.subTest(bad=bad), self.assertRaises(ValueError):
                check(dict(doc, proceduralTrees=bad))
        for bad in ("e_dogwood_1_3", "jumbo_tree_01_1", "vegetation_trees_01_7"):
            changed = deepcopy(doc)
            changed["layers"]["0_Vegetation"]["5,6"] = bad
            with self.subTest(tile=bad), self.assertRaises(ValueError):
                check(changed)
        self.assertTrue(self.errors(dict(doc,proceduralTrees={})))
        self.assertTrue(self.errors(dict(doc,spawn=[5,6,0])))
        self.assertTrue(self.errors(dict(doc,gameplay=[
            dict(box=[6,7,1,1],kind="spawn",value="unemployed")])))
        doc["layers"]["1_Vegetation"] = doc["layers"].pop("0_Vegetation")
        with self.assertRaises(ValueError):
            check(doc)

    def test_terrain_edits_warn_once_at_the_first_affected_tree(self):
        doc = project()
        doc["layers"]["0_Floor"] = {"5,6":"blends_street_01_80"}
        doc["voids"] = {"6,7":1}
        reports = [i for i in validate(doc,catalog()) if "procedural tree" in i["message"]]
        self.assertEqual([(i["level"],i["pos"]) for i in reports],[("warning",[5,6,0])])

    def test_biome_only_repaint_preserves_all_other_channels_and_pixels(self):
        doc = project()
        # The source already has the same tiles, so no lotpack edits occur.
        self.assertEqual(foliage_masks(doc,deepcopy(doc)),{})
        write_features(doc,self.folder,[],(0,0,0),{})
        with Image.open(self.folder/"maps/biomemap_900_900.png") as actual:
            expected = Image.new("RGB",(256,256),(254,254,254))
            expected.putpixel((5,6),(230,254,254))
            expected.putpixel((6,7),(217,254,254))
            self.assertEqual(expected.tobytes(),actual.tobytes())

    def test_explicit_plants_clearings_and_tree_biomes_across_seam(self):
        doc = project()
        doc.update(size=[2,1],gameplay=[dict(kind="biome",value="96",box=[254,6,5,1])],
                   proceduralTrees={"255,6":153,"256,6":179})
        layer = doc["layers"]["0_Vegetation"]
        layer.clear()
        layer.update({"254,6":"e_dogwood_1_3","255,6":"vegetation_trees_01_8",
                      "256,6":"jumbo_tree_01_0"})
        original = {"layers":{"0_Vegetation":{"257,6":"vegetation_trees_01_10"}}}
        masks = foliage_masks(doc,original)
        write_features(doc,self.folder,[],(0,0,0),masks)
        with Image.open(self.folder/"maps/biomemap_900_900.png") as left:
            self.assertEqual(left.getpixel((254,6)),(64,96,96))
            self.assertEqual(left.getpixel((255,6)),(153,96,96))
        with Image.open(self.folder/"maps/biomemap_901_900.png") as right:
            self.assertEqual(right.getpixel((0,6)),(179,96,96))
            self.assertEqual(right.getpixel((1,6)),(64,96,96))
            self.assertEqual(right.getpixel((2,6)),(96,96,96))

    def test_editable_archive_retains_markers_and_biomes_without_art(self):
        doc = project()
        raw = export_project(doc)
        with ZipFile(BytesIO(raw)) as archive:
            self.assertFalse(any(n.endswith(".png") for n in archive.namelist()))
            tmx = archive.read("cell_0_0.tmx")
            self.assertIn(b'Tiles/vegetation_trees_01.png',tmx)
            self.assertIn(b'Tiles/2x/jumbo_tree_01.png',tmx)
            self.assertNotIn(b"Unresolved",tmx)
        self.assertEqual(import_project("grove.zip",raw),(doc,[]))

    def test_native_new_palette_entry_and_existing_marker_repaint(self):
        # 40,36 has normal markers and no jumbo in its original palette.
        doc = import_cells([40,36],[1,1])
        tiles = doc["layers"]["0_Vegetation"]
        original = read_cell(SOURCE,40,36)
        self.assertNotIn("jumbo_tree_01_0",original.palette)
        self.assertIn(tiles["4,107"],TREE_MARKERS)
        tiles["3,4"] = "jumbo_tree_01_0"
        doc["proceduralTrees"] = {"3,4":153,"4,107":243}
        result = build(doc,self.folder,lambda _:None)
        verify_source(doc)
        self.assertEqual(result["native"]["edits"],1)
        self.assertEqual(result["proceduralTrees"],2)
        self.assertNotIn("foliageSquares",result)
        cell = read_cell(self.folder/"lots",40,36)
        self.assertEqual(cell.tiles[3,4,0], [*original.tiles[3,4,0],"jumbo_tree_01_0"])
        self.assertEqual(cell.flags,original.flags)
        name = "maps/biomemap_40_36.png"
        with Image.open(SOURCE/name) as src:
            expected = src.convert("RGB")
        for xy,value in [((3,4),153),((4,107),243)]:
            expected.putpixel(xy,(value,*expected.getpixel(xy)[1:]))
        with Image.open(self.folder/"local"/doc["id"]/"common/media/maps"/result["map"]/name) as actual:
            self.assertEqual(expected.tobytes(),actual.tobytes())

    @skipUnless(os.environ.get("ZM_TEST_WORLDED")=="1","Requires WorldEd")
    def test_worlded_keeps_all_five_ids_alongside_fixed_trees(self):
        doc = project()
        layer = doc["layers"]["0_Vegetation"]
        for i,tile in enumerate(sorted(TREE_MARKERS)):
            pos = f"{10+i},11"
            layer[pos] = tile
            doc["proceduralTrees"][pos] = 255
        layer["15,11"] = "e_virginiapine_1_3"
        summary = build(doc,self.folder,lambda _:None)
        self.assertEqual(summary["proceduralTrees"],7)
        self.assertEqual(summary["foliageSquares"],1)
        cell = read_cell(self.folder/"lots",900,900)
        self.assertTrue(TREE_MARKERS.issubset(cell.palette))
        self.assertTrue(all(cell.flags[i,11]==0 for i in range(10,16)))
        image = "Grove/common/media/maps/Test Grove, KY/maps/biomemap_900_900.png"
        with ZipFile(self.folder/"local.zip") as local, ZipFile(self.folder/"Workshop.zip") as workshop:
            pixels = local.read(image)
            self.assertEqual(pixels,workshop.read("Grove/Contents/mods/"+image))
        with Image.open(BytesIO(pixels)) as actual:
            self.assertEqual(actual.getpixel((5,6)),(230,254,254))
            self.assertEqual(actual.getpixel((14,11)),(255,254,254))
            self.assertEqual(actual.getpixel((15,11)),(64,254,254))
