# SPDX-License-Identifier: MPL-2.0
"""Exercise generated and legacy recipes in the same local brush library."""
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest import TestCase

import _paths  # noqa: F401
from editor_model import FOREST_BIOMES, ROOT, Store
from forest_store import brushes, validate


def fixed():
    return dict(size=23,density=62,feather=34,clustering=47,spacing=1,seed=0,
                protectZones=True,naturalOnly=True,shuffle=False,mode="add",
                shape="circle",weights={"treeSmall":8,"shrubs":13},excluded=[])


def procedural():
    return dict(fixed(),generation="procedural",biome=230,jumbo=25,eraseScope="procedural")


class ProceduralBrushStoreTests(TestCase):
    def test_old_and_new_recipes_survive_reopening(self):
        with TemporaryDirectory(dir=ROOT/"build") as tmp:
            folder=Path(tmp)/"projects"
            store=Store(folder)
            older=dict(name="Woodland",settings=fixed())
            legacy=brushes(store,older)["id"]
            recipe=dict(name="Mixed birch",settings=procedural())
            current=brushes(store,recipe)["id"]
            self.assertEqual(brushes(Store(folder))["items"],{legacy:older,current:recipe})
            eraser=dict(name="Clear markers",settings=dict(procedural(),mode="erase",density=100))
            brushes(store,dict(eraser,id=current))
            self.assertEqual(brushes(Store(folder))["items"],{legacy:older,current:eraser})

    def test_forest_pixels_and_marker_share_extremes(self):
        for red in FOREST_BIOMES:
            for share in (0,100):
                with self.subTest(biome=red,jumbo=share):
                    validate(dict(procedural(),biome=red,jumbo=share))
        validate(dict(procedural(),generation="fixed",eraseScope="mix"))

    def test_malformed_recipes(self):
        for key,bad in (("biome",(64,254,0,230.0,"230",None)),
                        ("generation",("random",True,None)),
                        ("jumbo",(-1,101,5.5,True,None)),
                        ("eraseScope",("mix","everything"))):
            for value in bad:
                with self.subTest(field=key,value=value),self.assertRaises(ValueError):
                    validate({**procedural(),key:value})
        for key in ("biome","jumbo"):
            settings=procedural()
            del settings[key]
            with self.subTest(missing=key),self.assertRaises(ValueError):
                validate(settings)
