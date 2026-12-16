# SPDX-License-Identifier: MPL-2.0
"""Basement generation depends on the cell owner and the installed layout files."""
import unittest
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest.mock import patch

from _paths import ROOT
import basements
import reference_zones
from editor_model import check, starter
from editor_interchange import export_project, import_project
import vanilla


def site(**fields):
    return dict(dict(kind="basement", value="N", stairX=1, stairY=1, box=[34, 34, 10, 10]), **fields)


class BasementTests(unittest.TestCase):
    def setUp(self):
        self.doc = starter()
        self.doc["gameplay"] = [site(access="ba_interior_north_06")]

    def test_metadata_and_fit(self):
        data = basements.options()
        self.assertTrue(data["layouts"])
        self.assertEqual(data["access"]["ba_interior_north_06"]["stairDir"], "N")
        row = dict(width=5, height=6, stairDir="N", stairx=1, stairy=1)
        props = dict(StairX=2, StairY=2, StairDirection="N")
        self.assertTrue(basements.fits(row, [0,0,6,7], props))
        self.assertFalse(basements.fits(row, [0,0,5,7], props))
        self.assertFalse(basements.fits(row, [0,0,6,7], dict(props, StairX=0)))
        self.assertFalse(basements.fits(row, [0,0,6,7], dict(props, StairDirection="W")))

    def test_editable_source_preserves_site_and_floor_hole(self):
        self.doc["voids"] = {"10,12":1}
        for k in ["0_Floor","0_FloorOverlay"]:
            self.doc["layers"].get(k,{}).pop("10,12",None)
        restored, _ = import_project("source.zip", export_project(self.doc))
        self.assertEqual(restored["gameplay"], self.doc["gameplay"])
        self.assertEqual(restored["voids"], self.doc["voids"])

    def test_bad_payloads(self):
        for fields in [dict(value="E"), dict(stairX=True), dict(stairY=8), dict(stairX=10),
                       dict(stairY=-1), dict(box=[5,5,1,10]), dict(access=42), dict(access="a/b"),
                       dict(access='a"'), dict(z=0), dict(name=""), dict(stairY=0, box=[0,0,10,10])]:
            with self.subTest(fields=fields), self.assertRaises(ValueError):
                check(dict(self.doc, gameplay=[site(**fields)]))

    def test_bad_placement(self):
        for marker in [site(access="ba_interior_west_02"), site(access="unknown"),
                       site(box=[0,0,2,4]), site(access="ba_interior_north_06", stairX=0, box=[255,0,2,4])]:
            with self.subTest(marker=marker), self.assertRaises(ValueError):
                basements.sites(check(dict(self.doc, gameplay=[marker])))
        with self.assertRaisesRegex(ValueError, "Overlapping"):
            basements.sites(dict(self.doc, gameplay=[site(), site(box=[42,41,10,10])]))
        self.doc["rooms"].append(dict(name="storage", x=32, y=34, z=-1, w=3, h=4))
        with self.assertRaisesRegex(ValueError, "fixed"):
            basements.sites(self.doc)

    def test_split_owner_and_no_game_art(self):
        self.doc.update(size=[2,2], gameplay=[site(), site(box=[300,70,10,10])])
        with TemporaryDirectory(dir=ROOT/"build") as tmp:
            west, east = Path(tmp)/"West, KY", Path(tmp)/"Test_East"
            west.mkdir()
            east.mkdir()
            info = {}
            basements.install(self.doc, west, east, info)
            self.assertEqual(info["basements"], dict(registered=2, authored=2))
            for dest, rel in ((west,34),(east,300)):
                self.assertEqual(list(dest.iterdir()), [dest/"basements.lua"])
                script=(dest/"basements.lua").read_text(encoding="utf-8")
                self.assertIn('local map = "'+dest.name+'"',script)
                self.assertEqual(script.count("registerBasementSpawnLocation"),1)
                self.assertIn('"Basement", '+str(self.doc["origin"][0]*256+rel)+',',script)
                self.assertNotIn("loadstring",script)

    def test_spawn_conflict_including_later_edits(self):
        for i in range(3):
            with self.assertRaisesRegex(ValueError, "spawn"):
                basements.sites(dict(self.doc, spawn=[35,35+i,0]))
        self.doc["gameplay"].append(dict(kind="spawn", value="chef", box=[35,36,1,1]))
        errors = []
        basements.sites(self.doc, lambda *a: errors.append(a))
        self.assertEqual(errors[0][0], "error")
        self.assertEqual(errors[0][2], [35,36,0])
        self.doc["gameplay"][-1]["z"] = 1
        self.assertEqual(len(basements.sites(self.doc)), 1)

    def test_untouched_edited_deleted_and_overridden(self):
        doc = dict(origin=[31,46], size=[1,1], vanilla={}, rooms=[])
        original = next(row for row in reference_zones.overlay(vanilla.SOURCE/"objects.lua",[31,46],[1,1])
                        if row["type"]=="Basement")
        key = original["id"]
        self.assertEqual(basements.sites(doc)[0][0], tuple(original["box"]))
        moved = dict(original["record"], x=8010)
        doc["editedZones"] = {key:moved}
        reference_zones.resolve(doc)
        self.assertEqual(basements.sites(doc)[0][0][0], 74)
        doc["rooms"] = [dict(x=75,y=120,w=3,h=3,z=-1,name="storage")]
        warnings = []
        self.assertEqual(basements.sites(doc, lambda *a:warnings.append(a)), [])
        self.assertEqual(warnings[0][0], "warning")
        doc.update(rooms=[], editedZones={}, removedZones=[key])
        self.assertEqual(basements.sites(doc), [])
        doc["gameplay"] = [site(box=[72,119,12,10])]
        self.assertEqual(len(basements.sites(doc)), 1)
        doc["removedZones"] = []
        with self.assertRaisesRegex(ValueError, "Overlapping"):
            basements.sites(doc)

    def test_without_templates_other_projects_still_work(self):
        with patch.object(basements, "catalog", return_value=({},{})):
            self.assertEqual(basements.sites(starter()), [])
            with self.assertRaisesRegex(ValueError, "No supported"):
                basements.sites(self.doc)
