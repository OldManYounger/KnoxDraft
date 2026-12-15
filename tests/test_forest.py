# SPDX-License-Identifier: MPL-2.0
"""Local brush storage, native export masks and single-client test scheduling."""
from copy import deepcopy
import os
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest import TestCase, skipUnless
from unittest.mock import patch

from PIL import Image

import _paths  # noqa: F401
from editor_model import ROOT, Store
from forest_store import brushes
from map_features import foliage_masks, write_features


def brush(name="Meadow"):
    settings=dict(size=1,density=100,feather=0,clustering=67,spacing=1,seed=2**32-1,
                  protectZones=True,naturalOnly=True,shuffle=False,mode="erase",eraseScope="mix",
                  shape="circle",weights={"grass":75,"treeSmall":25},excluded=["d_plants_1_16"])
    return dict(name=name,settings=settings)


class ForestStorageTests(TestCase):
    def setUp(self):
        self.tmp=TemporaryDirectory(dir=ROOT/"build")
        self.addCleanup(self.tmp.cleanup)
        self.store=Store(Path(self.tmp.name)/"projects")
        self.path=self.store.folder/"forest-brushes.json"

    def test_create_rename_copy_restore_remove(self):
        self.assertEqual(brushes(self.store),{"items":{}})
        self.assertFalse(self.path.exists())
        uid=brushes(self.store,brush(" Meadow "))["id"]
        other=brushes(self.store,brush("Second"))["id"]
        with self.assertRaises(ValueError):
            brushes(self.store,brush("MEADOW"))
        change=brush("River & valley")
        change["settings"]["seed"]=0
        result=brushes(self.store,dict(change,id=uid))
        self.assertEqual(result["items"][uid],change)
        self.assertEqual(brushes(Store(self.store.folder))["items"],result["items"])
        self.assertEqual(brushes(self.store,dict(id=uid,remove=True))["items"],{other:brush("Second")})
        self.assertEqual(self.store.listing(),[])
        with self.assertRaises(ValueError):
            brushes(self.store,dict(id=uid,remove=True))

    def test_bad_changes_preserve_the_previous_collection(self):
        brushes(self.store,brush())
        original=self.path.read_bytes()
        for field,value in (("seed",-1),("seed",2**32),("shuffle",1),("size",True),
                            ("spacing",6),("density",101),("mode","write"),("eraseScope","walls"),
                            ("weights",{"bad&":1}),("weights",{"grass":-2}),("excluded",["../x_1"]),
                            ("extra",False)):
            item=brush("New")
            item["settings"][field]=value
            with self.subTest(field=field), self.assertRaises(ValueError):
                brushes(self.store,item)
        for change in (brush(" "),brush("x"*49),brush("bad\n"),dict(id="../foo",remove=True)):
            with self.assertRaises(ValueError):
                brushes(self.store,change)
        with patch("forest_store.os.replace",side_effect=OSError("disk error")), self.assertRaises(OSError):
            brushes(self.store,brush("Another"))
        self.assertEqual(self.path.read_bytes(),original)
        self.assertEqual(list(self.store.folder.iterdir()),[self.path])

    def test_damaged_collection_is_not_silently_reset(self):
        self.path.write_bytes(b"{")
        with self.assertRaises(ValueError):
            brushes(self.store,brush())
        self.assertEqual(self.path.read_bytes(),b"{")


class ForestMaskTests(TestCase):
    def test_only_ground_foliage_edits_including_native_clearings(self):
        source={"layers":{"0_Vegetation":{"0,0":"e_dogwood_1_3","255,255":"vegetation_trees_01_10"},
                          "0_Stack03":{"256,0":"jumbo_tree_01_3"}}}
        doc=deepcopy(source)
        self.assertEqual(foliage_masks(doc,source),{})
        del doc["layers"]["0_Vegetation"]["255,255"]
        del doc["layers"]["0_Stack03"]
        doc["layers"]["0_FloorOverlay"]={"257,0":"blends_grassoverlays_01_2","1,1":"blends_natural_01_4"}
        doc["layers"]["1_Vegetation"]={"10,11":"e_dogwood_1_3"}
        doc["layers"]["0_Vegetation"]["9,10"]="f_flowerbed_1_1"
        masks=foliage_masks(doc,source)
        self.assertEqual(set(masks),{(0,0),(1,0)})
        self.assertEqual(masks[0,0].getbbox(),(255,255,256,256))
        self.assertEqual(masks[1,0].getbbox(),(0,0,2,1))

    def test_new_map_mask_merges_after_explicit_biome_across_seam(self):
        doc=dict(origin=[900,900],size=[3,1],
                 layers={"0_Vegetation":{"255,5":"e_redmaple_1_3","256,5":"d_plants_1_32"}},
                 gameplay=[dict(kind="biome",value="96",box=[254,5,4,1])])
        with TemporaryDirectory(dir=ROOT/"build") as tmp:
            dest=Path(tmp)
            write_features(doc,dest,[],(0,0,0),foliage_masks(doc))
            for index,x,other in [(900,255,254),(901,0,1)]:
                with Image.open(dest/"maps"/f"biomemap_{index}_900.png") as image:
                    self.assertEqual(image.getpixel((x,5)),(64,96,96))
                    self.assertEqual(image.getpixel((other,5)),(96,96,96))
                    self.assertEqual(image.getpixel((x,4)),(254,254,254))
            self.assertFalse((dest/"maps/biomemap_902_900.png").exists())


@skipUnless(os.name=="nt","The local Solo launcher uses Windows.")
class SingleClientTests(TestCase):
    def test_busy_client_or_another_test_blocks_launch_and_exit_releases_lock(self):
        import playtest
        with TemporaryDirectory(dir=ROOT/"build") as tmp, patch.object(playtest.subprocess,"check_output") as listing:
            folder=Path(tmp)
            listing.return_value=b'"ProjectZomboid64.exe","123"\r\n'
            with self.assertRaises(TimeoutError), playtest.game_slot(folder,0):
                self.fail("A user game was already open")
            listing.return_value=b""
            with playtest.game_slot(folder,0):
                with self.assertRaises(TimeoutError), playtest.game_slot(folder,0):
                    self.fail("A second test acquired the game slot")
            with playtest.game_slot(folder,0):
                self.assertTrue(listing.called)
