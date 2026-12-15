# SPDX-License-Identifier: MPL-2.0
"""Additional integration checks for editor-only inputs and companion files."""
import os
from pathlib import Path
from tempfile import TemporaryDirectory
from io import BytesIO
from unittest import TestCase, skipUnless
from unittest.mock import patch
from PIL import Image
from zipfile import ZipFile
from hashlib import sha256

import _paths  # noqa: F401
import editor_assets as assets
import editor_interchange as exchange
from editor_model import ROOT, check, validate, starter
from editor_export import build
from atlas import inventory, overview, loot, zone_overlay, definitions, public_index
from map_features import write_features
from vanilla import import_cells,verify_source
if __package__:
    from .workshop_fixture import temporary_workshop
else:
    from workshop_fixture import temporary_workshop


class Features(TestCase):
    def test_source_is_read_only_and_import_identity_is_distinct(self):
        first=import_cells([35,35],[1,1])
        second=import_cells([35,35],[1,1])
        self.assertEqual(first["vanilla"],second["vanilla"])
        self.assertNotEqual(first["id"],second["id"])
        first["layers"]["0_Floor"]["14,238"]="floors_interior_carpet_01_0"
        self.assertNotEqual(first["layers"],second["layers"])
        verify_source(first)
        with self.assertRaises(ValueError):
            check({**first,"origin":[34,35]})
        with self.assertRaises(ValueError):
            import_cells(["../maps",0],[1,1])

    def test_atlas_without_workshop(self):
        with patch("atlas.WORKSHOP", None):
            inventory.cache_clear()
            self.addCleanup(inventory.cache_clear)
            data, sources = inventory()
            self.assertIn([35,35], data["cells"])
            self.assertFalse(data["mods"] or data["coverage"] or sources)
            self.assertFalse(public_index()["workshopEnabled"])

    def test_atlas_and_loot(self):
        self.enterContext(temporary_workshop())
        data=inventory()[0]
        self.assertIn([35,35],data["cells"])
        self.assertTrue(public_index()["workshopEnabled"])
        self.assertGreater(len(data["cells"]),4000)
        self.assertEqual(data["coverage"], {"24,42": ["ZMTestOverlap", "ZMTestTiles"]})
        self.assertIn("kitchen",loot())
        self.assertTrue(zone_overlay([35,35],[1,1]))
        self.assertEqual(Image.open(BytesIO(overview())).size,(1248,1008))

    def test_zone_and_spawn_validation(self):
        d=starter()
        for box,kind,value in (([0,0,1,1],"zone",'abc"'),([1,2,-1,5],"map","forest"),
                               ([0,0,256,256],"biome","121"),([1,2,7,3],"parking","X")):
            with self.assertRaises(ValueError):
                check({**d,"gameplay":[dict(box=box,kind=kind,value=value)]})
        with self.assertRaises(ValueError):
            check({**d,"publication":{"description":"test\nid=other"}})
        d["dependencies"]=["UnknownLocalProvider1234"]
        self.assertTrue(any(issue["level"]=="error" for issue in validate(d,assets.catalog())))
        d["gameplay"]=[dict(box=[121,120,1,1],kind="spawn",value="unemployed")]
        with TemporaryDirectory(dir=ROOT/"build") as temp:
            write_features(d,Path(temp),[],(11132,8315,0))
            lua=(Path(temp)/"spawnpoints.lua").read_text()
            self.assertIn("posX = 11129, posY = 8312",lua)
            self.assertEqual(lua.count("posZ = 0"),2)

    def test_custom_sheet_registration_and_ownership(self):
        self.enterContext(temporary_workshop())
        owner="ZMTestTiles"
        sheet="test_sheet_1"
        self.assertTrue(any(n==sheet for p in definitions(owner) for n,_ in assets._definitions(p)))
        image=Image.new("RGBA",(1024,256),(32,70,90,255))
        buf=BytesIO()
        image.save(buf,format="PNG")
        with TemporaryDirectory(dir=ROOT/"build") as temp:
            sheets=Path(temp)/"sheets"
            with patch.object(assets,"SHEETS",sheets),patch.object(assets,"CACHE",Path(temp)/"cache"),patch.object(exchange,"SHEETS",sheets):
                (sheets/"Tiles2x.pack").mkdir(parents=True)
                (sheets/"Tiles2x.pack"/"demo.png").write_bytes(buf.getvalue())
                assets._load.cache_clear()
                exchange._sheets.cache_clear()
                exchange._sheet.cache_clear()
                try:
                    with self.assertRaises(ValueError):
                        assets.add_custom("../bad",owner,buf.getvalue())
                    assets.add_custom(sheet,owner,buf.getvalue())
                    self.assertEqual(assets.catalog()[sheet]["owner"],owner)
                    self.assertTrue(assets.catalog()[sheet]["defined"])
                    self.assertEqual(exchange._sheet(sheet)[1:],(1024,256))
                    with self.assertRaises(ValueError):
                        assets.add_custom(sheet,owner,buf.getvalue())
                finally:
                    assets._load.cache_clear()
                    exchange._sheets.cache_clear()
                    exchange._sheet.cache_clear()

    @skipUnless(os.environ.get("ZM_TEST_WORLDED")=="1","Full multi-cell verification")
    def test_four_cell_stage_avoids_legacy_diagonals(self):
        d=import_cells([34,34],[2,2])
        with TemporaryDirectory(dir=ROOT/"build") as temp:
            result=build(d,Path(temp),lambda s:None)
            self.assertEqual(result["native"],dict(identical=12,total=12,edits=0))
            self.assertEqual(result["mapOrder"][-1],"Muldraugh, KY")
            with ZipFile(Path(temp)/"native.zip") as archive:
                self.assertEqual(len(archive.namelist()),12)
                for path in archive.namelist():
                    self.assertEqual(sha256(archive.read(path)).hexdigest(),
                                     d["vanilla"]["hashes"][Path(path).name])
            maps=Path(temp)/"local"/d["id"]/"common/media/maps"
            for i,folder in enumerate(result["mapOrder"][:2]):
                self.assertEqual(sorted(f.name for f in (maps/folder).glob("*.lotheader")),
                                 [f"{34+i}_{y}.lotheader" for y in (34,35)])
            verify_source(d)
