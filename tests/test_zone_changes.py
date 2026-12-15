# SPDX-License-Identifier: MPL-2.0
"""Authorable non-vehicle zones must survive the same export paths as quick stamps."""
from pathlib import Path
from tempfile import TemporaryDirectory
import unittest
import xml.etree.ElementTree as ET

import _paths  # noqa: F401
from editor_export import _map_files
from editor_model import ROOT, check, starter
from map_features import check_zone_edit, map_shapes, write_features, zone_options
from vanilla_companions import _regions


class Properties(unittest.TestCase):
    def setUp(self):
        self.doc=starter()
        self.doc["gameplay"]=[
            dict(kind="map",box=[3,5,7,9],value="Industrial"),
            dict(kind="road",box=[10,8,10,3],value="secondary"),
            dict(kind="zone",box=[3,4,5,6],value="ZombiesType",name="Factory",z=1),
            dict(kind="zone",box=[8,8,3,4],value="Region",name="John's Yard"),
            dict(kind="spawn",box=[2,8,1,1],value="doctor",z=1),
            dict(kind="spawn",box=[6,4,1,1],value="doctor"),
            dict(kind="street",box=[0,0,10,3],value="Sand and Pine",width=4,axis="y"),
        ]

    def test_additive_native_and_authored_companions(self):
        d=check(self.doc)
        with TemporaryDirectory(dir=ROOT/"build") as tmp:
            folder=Path(tmp)
            rows=[]
            write_features(d,folder,rows,(11136,8320,0))
            self.assertEqual(_regions(folder,"objects = {\n"+"\n".join(rows)+"\n}"),3)
            out=(folder/"regions.lua").read_text()
            self.assertIn('name = "Factory", type = "ZombiesType"',out)
            self.assertIn('z = 1, width = 5',out)
            self.assertIn("John's Yard",out)
            spawn=(folder/"spawnpoints.lua").read_text()
            self.assertEqual(spawn.count('doctor ='),1)
            self.assertEqual(spawn.count('posX ='),3)
            self.assertIn('posZ = 1',spawn)
            street = ET.parse(folder/"streets.xml").find("street")
            self.assertEqual(street.get("width"),"4")
            pts=street.findall("./points/point")
            self.assertEqual(pts[0].get("x"),pts[1].get("x"))
            self.assertNotEqual(pts[0].get("y"),pts[1].get("y"))
            _map_files(d,folder)
            for text in ["Industrial","secondary"]:
                self.assertIn(text,(folder/"worldmap.xml").read_text())
                self.assertIn(text.encode(),(folder/"worldmap.xml.bin").read_bytes())

    def test_validation_applies_at_edit_and_save(self):
        for i,values in [(0,{"value":"invented"}),(1,{"value":"Medical"}),(2,{"z":-33}),
                         (2,{"name":"NotARealOutfit"}),(3,{"name":'X" }'}),
                         (4,{"value":"physician"}),(4,{"box":[1,2,3,4]}),
                         (6,{"axis":"bad"}),(6,{"width":False}),(6,{"vehicle":{}})]:
            row={**self.doc["gameplay"][i],**values}
            d={**self.doc,"gameplay":[row]}
            with self.subTest(row=row):
                with self.assertRaises(ValueError):
                    check(d)
                with self.assertRaises(ValueError):
                    check_zone_edit(d)

    def test_vehicle_editor_and_named_zones(self):
        info=zone_options({"vehicles":True})
        self.assertIn("police",info["vehicles"]["distributions"])
        self.assertIn("army",info["vehicles"]["unsupported"])
        self.assertIn("Factory",info["schema"]["ZombiesType"]["names"])
        self.assertIn("Industrial",info["options"]["map"])
        row=dict(kind="parking",box=[1,1,5,3],value="auto",vehicle={"distribution":"fire"})
        check_zone_edit({**self.doc,"gameplay":[row]})
        with TemporaryDirectory(dir=ROOT/"build") as tmp:
            folder=Path(tmp)
            rows=[]
            write_features({**self.doc,"gameplay":[row]},folder,rows,(1,1,0))
            self.assertNotIn("Direction",rows[0])
            self.assertEqual(_regions(folder,"objects = {\n"+rows[0]+"\n}"),1)

    def test_binary_map_tags_match_editor(self):
        for k in zone_options({})["options"]["map"]:
            d={**self.doc,"gameplay":[dict(kind="map",box=[1,1,5,3],value=k)]}
            self.assertEqual(len(list(map_shapes(check(d)))),1)
