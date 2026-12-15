# SPDX-License-Identifier: MPL-2.0
"""Exercise local mappings as graph invariants and real native cell IDs."""
import os
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest import TestCase, skipUnless

import _paths  # noqa: F401
from cell_reader import read_cell
from editor_assets import catalog
from editor_interchange import export_project, import_project
from editor_model import Store, starter
from editor_variants import enrich


class Variants(TestCase):
    @classmethod
    def setUpClass(cls):
        # Copy the top-level rows to avoid changing the server's cached catalog.
        cls.sheets = enrich({k:dict(v) for k,v in catalog().items()})
        cls.variants = {f"{name}_{n}":q for name,meta in cls.sheets.items()
                        for n,q in meta.get("variants",{}).items()}

    def test_all_cycles_are_closed_and_reversible(self):
        self.assertGreater(len(self.variants),8000)
        for tile, row in self.variants.items():
            sheet, slot = tile.rsplit("_",1)
            self.assertIn(slot,self.sheets[sheet]["bounds"])
            self.assertNotIn("SpriteGridPos",self.sheets[sheet]["props"].get(slot,{}))
            for action, undo in (("cw","ccw"), ("ccw","cw"), ("mirror","mirror")):
                if action not in row:
                    continue
                other = row[action]
                self.assertNotEqual(other,tile)
                self.assertEqual(self.variants[other][undo],tile)
            if "cw" in row:
                current = tile
                for _ in range(4):
                    current = self.variants[current]["cw"]
                self.assertEqual(current,tile)

    def test_direction_and_special_pairs(self):
        chair = "furniture_seating_indoor_03_"
        for slot, face in enumerate("ESWN",40):
            v = self.variants[chair+str(slot)]
            self.assertEqual(v["facing"],face)
            self.assertEqual(v["cw"],chair+str(40+(slot+1)%4))
            self.assertEqual(v["mirror"],chair+str(slot^1))
        for name, a, b in (("fixtures_windows_01",57,56), ("fixtures_doors_02",5,4),
                           ("walls_exterior_house_01",17,16), ("fencing_01",5,4),
                           ("street_trafficlines_01",18,16)):
            v = self.variants[f"{name}_{a}"]
            for key in ("cw","ccw","mirror"):
                self.assertEqual(v[key],f"{name}_{b}")
        wall = self.variants["walls_house_brick_01_0"]
        self.assertEqual(wall["mirror"],"walls_house_brick_01_MIRRORED_1")
        self.assertNotIn("cw",wall)
        for fixed in ("blends_natural_01_32", "e_redmaple_1_3", "f_bushes_1_71", "furniture_tables_low_01_0"):
            self.assertNotIn(fixed,self.variants)

    def test_duplicate_faces_or_mismatched_gameplay_have_no_guess(self):
        data = {"custom":{"tiles":[7,15,18,21], "defined":True, "props":{}}}
        sheet = data["custom"]
        for slot, face in zip(sheet["tiles"],"NSWE"):
            sheet["props"][str(slot)] = dict(Facing=face,CustomName="Chair",GroupName="Fancy")
        self.assertEqual(enrich(data)["custom"]["variants"]["7"]["cw"],"custom_21")
        sheet["props"]["21"]["solid"] = ""
        self.assertNotIn("variants",enrich(data)["custom"])
        sheet["props"]["21"].pop("solid")
        sheet["props"]["21"]["Facing"] = "W"
        self.assertNotIn("variants",enrich(data)["custom"])

    def fixture(self):
        doc = starter()
        for x, layer, tile, op in (
            (10,"Furniture","furniture_seating_indoor_03_40","cw"),
            (11,"Walls","fencing_01_5","ccw"),
            (12,"Windows","fixtures_windows_01_57","mirror"),
            (13,"Walls","walls_house_brick_01_0","mirror"),
        ):
            doc["layers"].setdefault("0_"+layer,{})[f"{x},10"] = self.variants[tile][op]
        return doc

    def test_save_reopen_editable_round_trip(self):
        doc = self.fixture()
        with TemporaryDirectory() as temp:
            store = Store(temp)
            store.save("a"*32,doc)
            saved = store.load("a"*32)
            self.assertTrue(doc==saved)
            entered, warnings = import_project("cell.zip",export_project(saved))
            self.assertEqual(warnings,[])
            self.assertTrue(entered==doc)

    @skipUnless(os.environ.get("ZM_TEST_WORLDED")=="1","Enable native WorldEd compiler")
    def test_compiled_sprite_and_matching_game_properties(self):
        from editor_export import build, ROOT
        with TemporaryDirectory(dir=ROOT/"build") as tmp:
            folder = Path(tmp)
            store = Store(folder/"projects")
            store.save("a"*32,self.fixture())
            doc = store.load("a"*32)
            job = folder/"job"
            job.mkdir()
            build(doc,job,lambda _:None)
            cell = read_cell(job/"lots",*doc["origin"])
            for x, layer, key in ((10,"Furniture","chairS"), (11,"Walls","HoppableW"),
                                  (12,"Windows","windowW"), (13,"Walls","FloorOverlay")):
                tile = cell.tiles[x,10,0][-1]
                self.assertEqual(tile,doc["layers"]["0_"+layer][f"{x},10"])
                name, index = tile.rsplit("_",1)
                self.assertIn(key,self.sheets[name]["props"][index])

    @skipUnless(os.environ.get("ZM_TEST_TRANSFORM_UI")=="1","Enable headless browser test")
    def test_transform_controls_and_preview(self):
        import subprocess
        from desktop import ROOT, serving
        with TemporaryDirectory(dir=ROOT/"build") as temp, serving(Path(temp),0) as server:
            subprocess.run(["node","tests/transforms_ui.cjs",server.url],cwd=ROOT,check=True,timeout=75)
