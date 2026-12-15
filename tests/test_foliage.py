# SPDX-License-Identifier: MPL-2.0
"""Check the actual forest palette against installed sprites and both export paths."""
import json
import os
from pathlib import Path
import subprocess
from tempfile import TemporaryDirectory
from unittest import TestCase, skipUnless
from zipfile import ZipFile

import _paths  # noqa: F401
from cell_reader import read_cell
from editor_assets import catalog
from editor_export import build
from editor_model import ROOT, starter
import vanilla


def read_palette():
    script = """
      import {readFileSync} from "node:fs"
      import {foliageGroups, forestPresets} from "./frontend/foliage.js"
      const catalog = JSON.parse(readFileSync(0,"utf8"))
      const groups = foliageGroups(catalog)
      // Simulate a missing sheet, an empty slot and an unsafe patched variant.
      delete catalog.e_virginiapine_1
      delete catalog.blends_grassoverlays_01.bounds[0]
      catalog.vegetation_foliage_01.props[2].container = "example"
      const filtered = foliageGroups(catalog).flatMap(g=>g.tiles.map(t=>t.id))
      console.log(JSON.stringify({groups, presets:forestPresets, filtered}))
    """
    assets = {k:v for k,v in catalog().items() if v["category"]=="Vegetation"}
    proc = subprocess.run(["node","--input-type=module","-e",script], cwd=ROOT,
                          input=json.dumps(assets),capture_output=True,text=True,
                          encoding="utf-8",timeout=30)
    if proc.returncode:
        raise ValueError(proc.stderr)
    return json.loads(proc.stdout)


class FoliageTests(TestCase):
    @classmethod
    def setUpClass(cls):
        cls.palette = read_palette()
        cls.choices = [(g["layer"],tile["id"]) for g in cls.palette["groups"] for tile in g["tiles"]]

    def test_palette_is_visible_safe_and_complete(self):
        art = catalog()
        ids = set()
        self.assertEqual(len(self.choices),75)
        self.assertEqual(sum(tile.startswith("e_") for _,tile in self.choices),11)
        for layer, ident in self.choices:
            self.assertNotIn(ident,ids)
            ids.add(ident)
            sheet,_,index = ident.rpartition("_")
            meta = art[sheet]
            self.assertTrue(meta["defined"])
            self.assertIn(index,meta["bounds"])
            self.assertEqual(vanilla.preferred(ident),layer)
            props = meta["props"].get(index,{})
            self.assertFalse(props.keys() & {"container","solid","solidtrans","solidfloor","water"})
            if sheet.startswith("e_"):
                self.assertIn("tree",props)
                self.assertEqual(index,"3")
            if layer=="FloorOverlay":
                self.assertIn("attachedFloor",props)
        filtered = self.palette["filtered"]
        self.assertFalse(any(tile.startswith("e_virginiapine_") for tile in filtered))
        self.assertNotIn("blends_grassoverlays_01_0",filtered)
        self.assertNotIn("vegetation_foliage_01_2",filtered)
        self.assertIn("vegetation_foliage_01_3",filtered)

    def test_b42_seasonal_variants_have_distinct_plant_choices(self):
        # NatureBush uses modulo 16. NaturePlants renders a non-blooming
        # base for each flower. Never offer that same base in another mix.
        groups = {g["id"]:g for g in self.palette["groups"]}
        def indices(group,prefix):
            return [int(t["id"].removeprefix(prefix)) for t in groups[group]["tiles"]
                    if t["id"].startswith(prefix)]
        bushes = indices("shrubs","f_bushes_1_")
        self.assertEqual(sorted(i%16 for i in bushes),list(range(16)))
        leafy = indices("understory","d_plants_1_")
        flowers = indices("wildflowers","d_plants_1_")
        self.assertEqual(sorted(leafy+[i-8 for i in flowers]),
                         [*range(16,24),*range(32,40),*range(48,56)])
        self.assertEqual(indices("grass","blends_grassoverlays_01_"),list(range(6)))
        self.assertEqual(indices("dryGrass","blends_grassoverlays_01_"),
                         [*range(8,14),*range(16,22)])

    def test_presets_reference_only_available_groups(self):
        groups = self.palette["groups"]
        keys = {g["id"] for g in groups}
        self.assertEqual(len(keys),len(groups))
        self.assertTrue(all(g["tiles"] for g in groups))
        presets = self.palette["presets"]
        self.assertEqual(len({p["id"] for p in presets}),len(presets))
        for p in presets:
            settings = p["settings"]
            self.assertEqual(set(settings["weights"]),keys)
            self.assertEqual(sum(settings["weights"].values()),100)
            self.assertTrue(all(0<=n<=100 for n in settings["weights"].values()))
            self.assertIn(settings["size"],range(1,102,2))
            self.assertIn(settings["spacing"],range(6))
            for field in ("density","feather","clustering"):
                self.assertIn(settings[field],range(101))

    def check_export(self, doc):
        # Use unoccupied ground in a fresh copy, excluding the required spawn.
        busy = set(doc.get("voids",{}))
        for layer,positions in doc["layers"].items():
            if layer!="0_Floor":
                busy.update(positions)
        x,y,_ = doc["spawn"]
        busy.add(f"{x},{y}")
        available = ((x,y) for x in range(112,144) for y in range(128,156)
                     if f"{x},{y}" not in busy)
        expected = {}
        for layer,tile in self.choices:
            x,y = next(available)
            key = f"{x},{y}"
            ground = doc["layers"].get("0_Floor",{}).get(key,doc["ground"])
            doc["layers"].setdefault("0_"+layer,{})[key] = tile
            expected[x,y,0] = [ground,tile]
        builds = ROOT/"build"
        builds.mkdir(exist_ok=True)
        with TemporaryDirectory(dir=builds) as temp:
            folder = Path(temp)
            result = build(doc,folder,lambda *_: None)
            cell = read_cell(folder/"lots",*doc["origin"])
            for point,stack in expected.items():
                self.assertEqual(cell.tiles[point],stack,(point,stack))
            with ZipFile(folder/"local.zip") as local, ZipFile(folder/"Workshop.zip") as workshop:
                prefix = f'{doc["id"]}/common/media/maps/{result["map"]}/'
                x,y = doc["origin"]
                name = prefix+f"world_{x}_{y}.lotpack"
                self.assertEqual(local.read(name),workshop.read(f'{doc["id"]}/Contents/mods/{name}'))

    def test_palette_on_imported_ground(self):
        doc = vanilla.import_cells([32,46],[1,1])
        self.check_export(doc)
        vanilla.verify_source(doc)

    @skipUnless(os.environ.get("ZM_TEST_WORLDED")=="1","Requires installed WorldEd")
    def test_palette_on_authored_ground(self):
        doc = starter()
        doc.update(layers={},rooms=[],roads=[],parking=[],heat={})
        self.check_export(doc)
