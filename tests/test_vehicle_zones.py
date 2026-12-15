# SPDX-License-Identifier: MPL-2.0
"""B42 parking presets, editor validation, isolated model pools and package parity."""
from copy import deepcopy
import os
from pathlib import Path
import re
import shutil
import subprocess
from tempfile import TemporaryDirectory
import unittest
from unittest.mock import patch
from zipfile import ZipFile

import _paths  # noqa: F401
from editor_model import ROOT
from map_features import check_features
import vehicle_zones as zones


def stall(name="medium", direction="E", *, face=False, custom=None):
    vehicle = dict(distribution=name, faceDirection=face)
    if custom is not None:
        vehicle["custom"] = custom
    return dict(kind="parking", value=direction, box=[42, 64, 5, 3], vehicle=vehicle)


def plan(**settings):
    return dict(vehicles=[dict(id="Base.Van", skin=-1, weight=2),
                          dict(id="Fleet.Unit_2", skin=1, weight=3)], **settings)


class VehicleZones(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        (ROOT/"build").mkdir(exist_ok=True)
        cls.data = zones.catalog()

    def test_installed_choices_and_army_labels(self):
        preset = self.data["distributions"]
        self.assertTrue({"police", "fire", "delivery", "farm", "trades", "rtrafficjamn"} <= preset.keys())
        self.assertNotIn("army", preset)
        self.assertIn("army", self.data["unsupported"])
        self.assertEqual(preset["police"]["chanceToSpawnNormal"], 70)
        self.assertEqual(preset["medium"]["chanceToSpawnNormal"], 0)
        self.assertEqual(preset["fire"]["chanceToSpawnSpecial"], 0)
        self.assertEqual(preset["business2"], preset["business"])
        self.assertEqual(preset["rtrafficjame"], preset["trafficjame"])
        scripts = set(self.data["models"])
        for name, pool in preset.items():
            with self.subTest(name=name):
                self.assertFalse({v["id"] for v in pool["vehicles"]}-scripts)
                zones.validate(stall(name, custom=pool))

    def test_legacy_automatic_and_forced_stalls(self):
        row = dict(kind="parking", value="W", box=[2, 5, 12, 5])
        self.assertEqual(zones.parking_lua(row, 100, 200, "Map"),
                         '    { name = "medium", type = "ParkingStall", x = 100, y = 200, z = 0, '
                         'width = 12, height = 5, properties = { Direction = "W" } },')
        line = zones.parking_lua(stall("police", "N", face=True), 103, 209, "Map")
        self.assertIn('name = "police"', line)
        self.assertIn('Direction = "N", FaceDirection = true', line)
        auto = stall("fire", "auto")
        self.assertNotIn("properties", zones.parking_lua(auto, 100, 300, "Map"))
        with TemporaryDirectory(dir=ROOT/"build") as directory:
            doc = dict(id="Map", gameplay=[row, auto])
            self.assertEqual(zones.install(doc, directory), 0)
            self.assertEqual(list(Path(directory).iterdir()), [])

    def test_bad_fields_and_unsuitable_settings(self):
        def bad_model(**fields):
            return stall(custom=dict(vehicles=[dict({"id":"Base.Van", "weight":2}, **fields)]))
        cases = [
            stall("army"), stall("unknown"), stall("medium", "Z"), stall("medium", "auto", face=True),
            stall(face=1), stall(custom={}), stall(custom=plan(randomAngle=0)),
            stall(custom=plan(forceSpawn=1)),
            stall(custom=plan(baseVehicleQuality=1.21)), stall(custom=plan(baseVehicleQuality=float("nan"))),
            stall(custom=plan(spawnRate=True)), stall(custom=plan(chanceToPartDamage=-1)),
            stall(custom=plan(chanceToSpawnKey=101)), stall(custom=plan(specialCar=True)),
            stall(custom=dict(vehicles=plan()["vehicles"]*2)),
            bad_model(id='Base.Car"] = nil'), bad_model(id="Van"), bad_model(weight=0),
            bad_model(weight=1.5), bad_model(weight=100001), bad_model(skin=256), bad_model(skin=True),
            dict(stall(), vehicle={"unrecognized":False}), dict(stall(), vehicle=False),
            dict(stall(), vehicle={"custom":None}), dict(stall(), vehicle={"distribution":[]})
        ]
        for row in cases:
            with self.subTest(row=row), self.assertRaises(ValueError):
                check_features(dict(id="Map", size=[1, 1], gameplay=[row]))

    def test_lua_keys_are_local_stable_and_reused(self):
        row = stall(custom=plan())
        copy = dict(deepcopy(row), value="S", box=[72, 68, 15, 5])
        key = zones.distribution_name(row, "Map")
        self.assertRegex(key, r"^zmv_[a-f0-9]{24}$")
        self.assertEqual(key, zones.distribution_name(copy, "Map"))
        self.assertNotEqual(key, zones.distribution_name(row, "MapB"))
        self.assertNotEqual(key, zones.distribution_name(stall(custom=plan(spawnRate=100)), "Map"))
        mixed_case = stall("luxuryDealership")
        alias = zones.distribution_name(mixed_case, "Map")
        self.assertRegex(alias, r"^zmv_[a-f0-9]{24}$")
        with TemporaryDirectory(dir=ROOT/"build") as directory:
            self.assertEqual(zones.install(dict(id="Map", gameplay=[row, copy, mixed_case]), directory), 2)
            file, = Path(directory).glob("media/lua/shared/*.lua")
            text = file.read_text()
            for name in (key, alias):
                self.assertEqual(text.count('VehicleZoneDistribution["'+name+'"]'), 1)
            self.assertIn('["Base.Van"] = {index = -1, spawnChance = 40}', text)
            self.assertIn('["Fleet.Unit_2"] = {index = 1, spawnChance = 60}', text)
            self.assertNotIn("specialCar", text)

    def test_ordinary_vehicle_blend_merges_duplicates_and_stays_local(self):
        weights = zones._blend(dict(plan(), chanceToSpawnNormal=25))
        self.assertAlmostEqual(weights["Fleet.Unit_2"][1], 45)
        self.assertGreater(weights["Base.Van"][1], 30)
        self.assertAlmostEqual(sum(weight for _, weight in weights.values()), 100)
        self.assertNotIn("Fleet.Unit_2", zones._blend(dict(plan(), chanceToSpawnNormal=100)))
        self.assertEqual(len(zones._blend(dict(plan(), chanceToSpawnNormal=0))), 2)

    def test_mod_inventory_only_uses_selected_provider_inside_workshop(self):
        with TemporaryDirectory(dir=ROOT/"build") as directory:
            workshop = Path(directory)/"workshop"
            mod = workshop/"1/mods/test"
            source = mod/"42/media/scripts/fleet.txt"
            source.parent.mkdir(parents=True)
            source.write_text("module Fleet {\n// vehicle Disabled {}\n/*\nvehicle Old {}\n*/\nvehicle Unit_2 {}\n}")
            outside = Path(directory)/"Other"
            (outside/"42/media/scripts").mkdir(parents=True)
            (outside/"42/media/scripts/hidden.txt").write_text("module Outside {\nvehicle Private {}\n}")
            inventory = ({}, {"TestFleet":mod, "Other":outside})
            with patch("atlas.WORKSHOP", workshop), patch("atlas.inventory", return_value=inventory):
                zones._provider.cache_clear()
                self.addCleanup(zones._provider.cache_clear)
                self.assertNotIn("Fleet.Unit_2", zones.catalog()["models"])
                data = zones.catalog(["TestFleet", "Other"])
                self.assertEqual(data["providers"], {"Fleet.Unit_2":["TestFleet"]})
                self.assertIn("Fleet.Unit_2", data["models"])
                for identifier in ("../test", "..", "C:/test", "foo/bar", None):
                    with self.assertRaises(ValueError):
                        zones.catalog([identifier])

    def test_unknown_model_warning_respects_dependencies_and_exact_case(self):
        doc = dict(gameplay=[stall(custom=plan()), stall(custom=plan())])
        self.assertEqual(len(zones.warnings(doc)), 1)
        self.assertIn("Fleet.Unit_2", zones.warnings(doc)[0])
        doc["dependencies"] = ["FleetProvider"]
        with patch.object(zones, "_provider", return_value={"Fleet.Unit_2"}):
            self.assertEqual(zones.warnings(doc), [])
            doc["gameplay"][0]["vehicle"]["custom"]["vehicles"][1]["id"] = "Fleet.unit_2"
            self.assertIn("Fleet.unit_2", zones.warnings(doc)[0])

    def test_executable_lua_has_private_tables_and_all_advanced_values(self):
        row = stall(custom=plan(spawnRate=99, baseVehicleQuality=1.2, chanceToPartDamage=5,
                    chanceToSpawnKey=75, chanceToSpawnBurnt=7, chanceToSpawnSpecial=6,
                    chanceToSpawnNormal=20, chanceOfOverCar=4, randomAngle=True, forceSpawn=True))
        key = zones.distribution_name(row, "Map")
        with TemporaryDirectory(dir=ROOT/"build") as directory:
            zones.install(dict(id="Map", gameplay=[row]), directory)
            file, = Path(directory).glob("media/lua/shared/*.lua")
            source = 'VehicleZoneDistribution = {medium = {spawnRate=16}}\n'+file.read_text()
        source += """
local pool = VehicleZoneDistribution["%s"]
assert(pool and VehicleZoneDistribution.medium.spawnRate == 16)
assert(not pool.specialCar and pool.randomAngle and pool.forceSpawn)
assert(pool.spawnRate==99 and pool.baseVehicleQuality==1.2)
assert(pool.chanceToPartDamage==5 and pool.chanceToSpawnKey==75)
assert(pool.chanceToSpawnBurnt==7 and pool.chanceToSpawnSpecial==6 and pool.chanceOfOverCar==4)
assert(pool.vehicles["Fleet.Unit_2"].spawnChance==48)
local count = 0
for _,v in pairs(pool.vehicles) do count = count+v.spawnChance end
assert(math.abs(count-100)<0.000001)
""" % key
        if lua := shutil.which("lua"):
            subprocess.run([lua,"-"], input=source, text=True, check=True)
        elif library := os.environ.get("ZM_TEST_LUA51_DLL"):
            from test_reference_zones import _run_lua51
            _run_lua51(source.encode(), library)
        else:
            self.skipTest("Optional Lua smoke test requires lua or ZM_TEST_LUA51_DLL.")

    def test_both_playable_archives_include_exact_parking_rows_and_lua(self):
        import vanilla
        from editor_export import build

        doc = vanilla.import_cells([32,46], [1,1])
        rows = [stall("fire", "auto"), stall("police", "W", face=True),
                stall(custom=plan(spawnRate=100, chanceToSpawnNormal=35))]
        for index, row in enumerate(rows):
            row["box"][1] += 8*index
        doc["gameplay"] = rows
        expected = [zones.parking_lua(row, 8192+42, 11776+row["box"][1], doc["id"]) for row in rows]
        with TemporaryDirectory(dir=ROOT/"build") as directory:
            root = Path(directory)
            report = build(doc, root, lambda _:None)
            self.assertEqual(report["vehicleDistributions"], 1)
            with ZipFile(root/"local.zip") as local, ZipFile(root/"Workshop.zip") as workshop:
                names = local.namelist()
                script, = [n for n in names if re.search("/42/media/lua/shared/ZMVehicles_.*lua$", n)]
                regions, = [n for n in names if n.endswith("/regions.lua")]
                for name in (script, regions):
                    packaged, = [n for n in workshop.namelist() if n.endswith(name)]
                    self.assertEqual(local.read(name), workshop.read(packaged))
                for line in expected:
                    self.assertIn(line.encode(), local.read(regions))
                self.assertIn(zones.distribution_name(rows[-1], doc["id"]).encode(), local.read(script))
        vanilla.verify_source(doc)
