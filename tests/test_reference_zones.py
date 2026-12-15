# SPDX-License-Identifier: MPL-2.0
"""Native references, scoped replacements and exclusions, and generated Lua."""
import json
import os
from pathlib import Path
import shutil
import subprocess
from tempfile import TemporaryDirectory
from unittest import TestCase
from unittest.mock import patch
from zipfile import ZipFile

import _paths  # noqa: F401
from atlas import zone_overlay
from editor_export import build
from editor_model import ROOT, check
import reference_zones as zones
import vanilla


class References(TestCase):
    def setUp(self):
        self.rows = zone_overlay([32,46], [1,1])
        self.parking = next(r for r in self.rows if r["box"] == [149,26,5,3])
        self.legacy = next(r for r in self.rows if r["referenceOnly"] and r["removable"])
        self.doc = dict(version=1, id="ZM_Test", name="Test", origin=[32,46], size=[1,1],
                        ground="blends_natural_01_32", layers={}, rooms=[], roads=[], parking=[],
                        spawn=[0,0,0], heat={}, vanilla=dict(origin=[32,46], size=[1,1],
                                                           hashes={}, stats={}, patterns=[], order={}))

    def test_identifiers_are_global_and_references_are_not_clipped(self):
        row = self.parking
        self.assertEqual((row["type"], row["z"], row["removable"]), ("ParkingStall", 0, True))
        self.assertEqual(row["id"], "zone-10e99ddbe09f792b2db55df39d02d977")
        larger = {r["id"]: r for r in zone_overlay([31,45], [3,3])}
        self.assertEqual(larger[row["id"]]["box"], [405,282,5,3])
        crossing = next(r for r in self.rows if r["box"] == [255,24,11,17])
        self.assertFalse(crossing["removable"])
        self.assertTrue(larger[crossing["id"]]["removable"])
        with self.assertRaisesRegex(ValueError, "outside"):
            check(dict(self.doc, removedZones=[crossing["id"]]))
        with self.assertRaisesRegex(ValueError, "outside"):
            check(dict(self.doc, removedZones=[next(r["id"] for r in larger.values()
                                                       if r["box"][0] < 128)]))

    def test_removed_zone_document_validation(self):
        key = self.parking["id"]
        for value in (None, key, [1], [{}], [key,key], ["zone-"+"0"*32],
                      ["../objects.lua"], [key]*10001):
            with self.assertRaises(ValueError):
                check(dict(self.doc, removedZones=value))
        self.assertTrue(check(dict(self.doc, removedZones=[])))
        self.doc["removedZones"] = [key]
        self.assertEqual(zones.resolve(check(self.doc))[0]["properties"], {"Direction":"E"})
        del self.doc["vanilla"]
        with self.assertRaisesRegex(ValueError, "Only vanilla"):
            check(self.doc)

    def test_editable_records_are_independent_and_cover_native_properties(self):
        row = self.parking
        source = row["record"]
        self.assertEqual((source["x"], source["y"]), (8341,11802))
        self.assertEqual(row["properties"], {"Direction":"E"})
        source["properties"]["Direction"] = "S"
        source["x"] = 1
        current = next(r for r in zone_overlay([32,46], [1,1]) if r["id"] == row["id"])
        self.assertEqual(current["record"]["properties"], {"Direction":"E"})
        self.assertEqual(current["record"]["x"], 8341)
        self.assertEqual(row["properties"], {"Direction":"E"})
        schema = zones.schema()
        self.assertEqual(set(schema), zones.ACTIVE | zones.REFERENCE_ONLY)
        self.assertIn("Army", schema["ZombiesType"]["names"])
        self.assertTrue(schema["ParkingStall"]["ground"])
        self.assertFalse(schema["ZombiesType"]["ground"])
        self.assertIn("MannequinSWAT", schema["Mannequin"]["properties"]["Script"]["choices"])
        for record, reason in zones._records(vanilla.SOURCE/"objects.lua").values():
            if not reason:
                fields = schema[record["type"]]["properties"]
                self.assertLessEqual(record.get("properties", {}).keys(), fields.keys())

    def test_edits_require_known_distinct_records_in_bounds(self):
        key = self.parking["id"]
        changed = dict(self.parking["record"], x=8342, width=4, name="PoLiCe",
                       properties={"Direction":"W", "FaceDirection":True})
        doc = dict(self.doc, editedZones={key:changed})
        self.assertEqual(zones._changes(check(doc)), ([], [(self.parking["record"], changed)]))
        self.assertTrue(check(dict(self.doc, editedZones={})))
        other = next(r for r in self.rows if r["box"] == [134,12,3,5])
        crossing = next(r for r in self.rows if not r["removable"])
        for value in (None, [key], {"../objects.lua":changed}, {"zone-"+"0"*32:changed},
                      {key:None}, {key:other["record"]}, {key:changed,other["id"]:changed},
                      {crossing["id"]:crossing["record"]}):
            with self.subTest(value=value), self.assertRaises(ValueError):
                check(dict(self.doc, editedZones=value))
        with self.assertRaisesRegex(ValueError, "also be edited"):
            check(dict(doc, removedZones=[key]))
        del doc["vanilla"]
        with self.assertRaisesRegex(ValueError, "Only vanilla"):
            check(doc)
        for bad in (dict(type="Ranch"), dict(script="run()"), dict(geometry="polygon"),
                    dict(name="army"), dict(name="unknown"), dict(name='a", bad="b'),
                    dict(name=[]), dict(x=0), dict(x=True), dict(width=-1), dict(height=0),
                    dict(z=1), dict(z=True), dict(properties=[]), dict(properties={"Direction":"SE"}),
                    dict(properties={"FaceDirection":True}), dict(properties={"FaceDirection":1}),
                    dict(properties={"Script":"Bogus"})):
            with self.subTest(bad=bad), self.assertRaises(ValueError):
                check(dict(self.doc, editedZones={key:dict(changed, **bad)}))

    def test_geometry_changes_are_absolute_and_preserve_the_shape_kind(self):
        factory = next(r for r in zone_overlay([41,39], [1,1])
                       if r["name"] == "Factory" and r.get("geometry") == "polygon")
        key = factory["id"]
        updated = dict(factory["record"], name="Police", z=1,
                       points=[10621,10111,10630,10111,10625,10114,10621,10111])
        doc = dict(self.doc, origin=[41,39], editedZones={key:updated})
        self.assertEqual(zones._changes(doc)[1], [(factory["record"], updated)])
        for bad in (dict(points=[1,2,3,4,5,6]), dict(points=[10621,10111,10622,10111,10623,10111]),
                    dict(points=[10621,10111,10630,10121,10627,10113,10621,10117]),
                    dict(points=updated["points"][:5]), dict(geometry="polyline"), dict(z=32),
                    dict(z=-33), dict(lineWidth=3), dict(name="UnknownZombieType")):
            with self.subTest(bad=bad), self.assertRaises(ValueError):
                zones.resolve(dict(doc, editedZones={key:dict(updated, **bad)}))
        path = next(r for r in zone_overlay([54,7], [1,1]) if r.get("lineWidth") == 6)
        edited = dict(path["record"], lineWidth=8)
        doc = dict(self.doc, origin=[54,7], editedZones={path["id"]:edited})
        self.assertEqual(zones._changes(doc)[1][0][1]["lineWidth"], 8)
        for bad in (dict(points=[13830,1797,13830,1797]), dict(lineWidth=65), dict(lineWidth=-2),
                    dict(lineWidth=32), dict(points=[13858,1821,13857,1822.5])):
            with self.subTest(bad=bad), self.assertRaises(ValueError):
                zones.resolve(dict(doc, editedZones={path["id"]:dict(edited, **bad)}))

    def test_typed_properties_follow_their_registered_zone(self):
        schema = zones.schema()
        samples = {}
        for row, reason in zones._records(vanilla.SOURCE/"objects.lua").values():
            if not reason:
                samples.setdefault(row["type"], row)
        examples = [
            ("Animal", {"Action":"Eat", "SpawnAnimals":False}, {"Action":"Invalid"}),
            ("Mannequin", {"Script":"MannequinSWAT", "Female":False}, {"Female":0}),
            ("Basement", {"StairDirection":"W", "StairX":1,"StairY":0},
                          {"StairDirection":"W", "StairX":1023, "StairY":0}),
            ("SpawnPoint", {"Professions":"nurse"}, {"Professions":123}),
            ("WaterFlow", {"WaterDirection":225, "WaterSpeed":.6}, {"WaterDirection":0}),
            ("WaterFlow", {"WaterDirection":0, "WaterSpeed":0}, {"WaterDirection":0, "WaterSpeed":float("nan")}),
            ("WaterZone", {"WaterShore":False, "WaterGround":True}, {"WaterShore":True, "WaterGround":1}),
            ("WorldGen", {"Rocks":False}, {"Rocks":"false"}),
            ("RoomTone", {"RoomTone":"Church", "EntireBuilding":False}, {"RoomTone":{}}),
        ]
        for kind,valid,invalid in examples:
            row = samples[kind]
            with self.subTest(kind=kind):
                zones._validate_edit(dict(row, properties=valid), row, (0,0,30000,30000), schema)
                with self.assertRaises(ValueError):
                    zones._validate_edit(dict(row, properties=invalid), row, (0,0,30000,30000), schema)

    def test_legacy_edits_stay_in_the_project(self):
        row = self.legacy
        summary = {}
        doc = dict(self.doc, editedZones={row["id"]:dict(row["record"], name="New label")})
        with TemporaryDirectory() as temp:
            zones.install(check(doc), Path(temp), "Test", summary)
            self.assertEqual(list(Path(temp).iterdir()), [])
        self.assertEqual(summary["editedZones"], 1)
        self.assertEqual(summary["editedReferenceOnly"], 1)

    def test_duplicate_and_unsupported_records_fail_closed(self):
        duplicate = '{ name = "", type = "ParkingStall", x = 2, y = 3, z = 0, width = 1, height = 1 },'
        unknown = duplicate.replace("ParkingStall", "Unknown")
        malformed = duplicate.replace(" },", ", properties = { Test = call() } },")
        text = "objects = {\n" + "\n".join([duplicate, duplicate, unknown, malformed]) + "\n}"
        with TemporaryDirectory() as temp, patch.object(vanilla, "SOURCE", Path(temp)):
            path = Path(temp)/"objects.lua"
            path.write_text(text)
            rows = zones.overlay(path, [0,0], [1,1])
            self.assertEqual(len({r["id"] for r in rows}), 4)
            for row in rows:
                self.assertFalse(row["removable"])
                self.assertTrue(row["reason"])
                with self.assertRaises(ValueError):
                    zones.resolve(dict(self.doc, origin=[0,0], removedZones=[row["id"]]))

    def test_active_kinds_and_multiline_properties(self):
        records = zones._records(vanilla.SOURCE/"objects.lua")
        supported = [row for row,reason in records.values() if not reason]
        self.assertTrue({"ParkingStall", "ZombiesType", "Mannequin", "Ranch", "SpawnPoint",
                         "ZoneStory", "WaterFlow", "WaterZone", "LootZone", "WorldGen",
                         "Basement", "Nav", "RoomTone"} <= {r["type"] for r in supported})
        self.assertTrue(any(r["type"] == "WaterFlow" and r["properties"]["WaterSpeed"] == .5
                            for r in supported))
        basement = next(r for r in supported if r["type"] == "Basement" and r["x"] == 8970)
        self.assertEqual(basement["properties"]["StairDirection"], "N")

    def test_native_geometry_keeps_local_coordinates_and_widths(self):
        rows = zone_overlay([41,39], [1,1])
        factory = next(r for r in rows if r["name"] == "Factory" and r.get("geometry") == "polygon")
        self.assertEqual(factory["box"], [193,109,41,60])
        self.assertTrue(factory["removable"] and not factory["referenceOnly"])
        self.assertEqual(factory["points"][:4], [233,167,233,109])
        crossing = next(r for r in rows if r["name"] == "Athletics" and r.get("geometry"))
        self.assertFalse(crossing["removable"])
        self.assertIn(-36, crossing["points"])
        with self.assertRaisesRegex(ValueError, "outside"):
            zones.resolve(dict(self.doc, origin=[41,39], removedZones=[crossing["id"]]))
        bigger = {r["id"]: r for r in zone_overlay([41,38], [1,2])}
        self.assertTrue(bigger[crossing["id"]]["removable"])
        self.assertEqual(bigger[factory["id"]]["points"][:4], [233,423,233,365])
        path = next(r for r in zone_overlay([33,24], [1,1])
                    if r["type"] == "Animal" and r["box"] == [82,4,13,13])
        self.assertEqual(path["geometry"], "polyline")
        self.assertNotIn("lineWidth", path)
        self.assertTrue(path["removable"] and not path["referenceOnly"])
        road = next(r for r in zone_overlay([54,7], [1,1]) if r.get("lineWidth") == 6)
        self.assertEqual(road["box"], [8,52,36,35])
        self.assertTrue(road["referenceOnly"])

    def test_path_padding_and_exact_original_sequences(self):
        text = """objects = {
  { name = "", type = "Animal", z = 1, geometry = "polyline", points = { 1, 3, 1, 3, 1, 4 } },
  { name = "", type = "Animal", z = 1, geometry = "polyline", lineWidth = 4, points = { 1, 3, 1, 4 } },
  { name = "", type = "Animal", z = 1, geometry = "polyline", lineWidth = 0, points = { 1, 3, 1, 4 } },
  { name = "", type = "ZombiesType", z = 0, geometry = "polygon", points = { 1,1, 3,1, 2,4, 1,1 } },
  { name = "", type = "ZombiesType", z = 0, geometry = "polygon", points = { 1,1, 3,1, 2,4 } },
}"""
        with TemporaryDirectory() as temp, patch.object(vanilla, "SOURCE", Path(temp)):
            path = Path(temp)/"objects.lua"
            path.write_text(text)
            rows = zones.overlay(path, [0,0], [1,1])
            self.assertEqual(len({r["id"] for r in rows}), 5)
            self.assertEqual(rows[0]["points"], [1,3,1,3,1,4])
            self.assertEqual(rows[0]["box"], [1,3,1,2])
            self.assertEqual(rows[1]["box"], [-1,1,5,6])
            self.assertFalse(rows[1]["removable"])
            self.assertEqual(rows[2]["box"], [1,3,1,2])
            self.assertEqual(rows[2]["lineWidth"], 0)
            self.assertEqual(rows[3]["points"][-2:], [1,1])
            self.assertNotEqual(rows[3]["points"], rows[4]["points"])
            ids = [r["id"] for r in rows if r["removable"]]
            zones.install(dict(self.doc, origin=[0,0], removedZones=ids), Path(temp), "Test", {})
            code = (Path(temp)/"media/lua/shared/ZMZones_ZM_Test.lua").read_text()
            self.assertIn('["points"]={1,3,1,3,1,4}', code)
            self.assertIn('["lineWidth"]=0', code)
            self.assertNotIn('["lineWidth"]=4', code)

    def test_ignored_legacy_reference_does_not_install_a_hook(self):
        summary = {}
        with TemporaryDirectory() as temp:
            zones.install(dict(self.doc, removedZones=[self.legacy["id"]]), Path(temp), "Test", summary)
            self.assertEqual(list(Path(temp).iterdir()), [])
        self.assertEqual(summary, {"removedZones":1, "removedReferenceOnly":1})

    def test_export_keeps_source_and_new_zones_and_both_archives_match(self):
        doc = vanilla.import_cells([32,46], [1,1])
        doc["removedZones"] = [self.parking["id"], self.legacy["id"]]
        doc["gameplay"] = [dict(kind="parking", box=[149,26,5,3], value="W")]
        (ROOT/"build").mkdir(exist_ok=True)
        with TemporaryDirectory(dir=ROOT/"build") as temp:
            path = Path(temp)
            result = build(doc, path, lambda message: None)
            self.assertEqual(result["companions"]["removedZones"], 2)
            self.assertEqual(result["companions"]["removedReferenceOnly"], 1)
            self.assertEqual(json.loads((path/"project.zmap").read_text())["removedZones"],
                             doc["removedZones"])
            script = f'{doc["id"]}/42/media/lua/shared/ZMZones_{doc["id"]}.lua'
            with ZipFile(path/"local.zip") as local, ZipFile(path/"Workshop.zip") as workshop:
                content = local.read(script)
                self.assertIn(b'["Direction"]="E"', content)
                self.assertNotIn(b'["x"]=8326', content)
                self.assertNotIn(b'removeZonesForLotDirectory', content)
                self.assertEqual(workshop.read(next(n for n in workshop.namelist() if n.endswith(script))),
                                 content)
                self.assertFalse(any(n.endswith("/objects.lua") for n in local.namelist()))
                regions = next(n for n in local.namelist() if n.endswith("/regions.lua"))
                self.assertIn(b'Direction = "W"', local.read(regions))
        vanilla.verify_source(doc)

    def test_managed_lua_hook_filters_only_exact_rows(self):
        # Run generated code against synthetic arrays. Never evaluate stock map files.
        keys = [row["id"] for row in self.rows if row["box"] in ([149,26,5,3],[134,12,3,5])]
        scripts = []
        with TemporaryDirectory() as temp:
            factory = next(r for r in zone_overlay([2,38], [1,1])
                           if r["name"] == "Factory" and r.get("geometry") == "polygon")
            animal = next(r for r in zone_overlay([33,24], [1,1])
                          if r["type"] == "Animal" and r["box"] == [82,4,13,13])
            for name, origin, key in (("Alpha",[32,46], keys[0]), ("Beta",[32,46], keys[1]),
                                      ("Gamma",[2,38],factory["id"]), ("Delta",[33,24],animal["id"])):
                doc = dict(self.doc, origin=origin, id=name, removedZones=[key])
                zones.install(doc, Path(temp), name, {})
                scripts.append((Path(temp)/f"media/lua/shared/ZMZones_{name}.lua").read_text())
        source = """
local start, finish
Events = {OnLoadedTileDefinitions={Add=function(f) assert(not start) start=f end},
          OnLoadedMapZones={Add=function(f) assert(not finish) finish=f end}}
local maps = {["Muldraugh, KY"]=true}
function getLotDirectories() return {contains=function(self,key) return maps[key] end} end
local rows
local function load(path) objects = rows return path end
reloadLuaFile = load
""" + "\n".join(scripts) + """
local a = {type="ParkingStall",name="",x=8341,y=11802,z=0,width=5,height=3,properties={Direction="E"}}
local b = {type="ParkingStall",name="",x=8326,y=11788,z=0,width=3,height=5,properties={Direction="S"}}
local alt = {type="ParkingStall",name="",x=8341,y=11802,z=0,width=5,height=3,properties={Direction="W"}}
local poly = {geometry="polygon",points={1,2,3,4}}
local source = "media/maps/Muldraugh, KY/objects.lua"
start()
assert(reloadLuaFile == load)
maps.Alpha = true
start()
rows = {a,b}
reloadLuaFile("media/maps/Other/objects.lua")
assert(#objects == 2 and reloadLuaFile ~= load)
rows = {poly,a,alt,b}
assert(reloadLuaFile(source) == source)
assert(reloadLuaFile == load and #objects == 3)
assert(objects[1] == poly and objects[2] == alt and objects[3] == b)
maps.Beta = true
start()
rows = {a,poly,b,alt}
reloadLuaFile(source)
assert(#objects == 2 and objects[1] == poly and objects[2] == alt)
start()
rows = {a,poly,a,alt}
reloadLuaFile(source)
assert(#objects == 4 and objects[2] == poly)
start()
rows = {alt}
reloadLuaFile(source)
assert(#objects == 1 and objects[1] == alt)
maps.Alpha, maps.Beta, maps.Gamma, maps.Delta = nil, nil, true, true
local factory = {name="Factory",type="ZombiesType",z=0,geometry="polygon",
                 points={603,9880,627,9880,627,9864,644,9864,644,9812,599,9812,599,9880}}
local other = {name="Factory",type="ZombiesType",z=0,geometry="polygon",
               points={603,9880,627,9880,627,9865,644,9864,644,9812,599,9812,599,9880}}
local animal = {name="",type="Animal",z=0,geometry="polyline",
                points={8530,6148,8540,6149,8542,6160,8533,6159},properties={AnimalType="predator",Action="Follow"}}
start()
rows = {a,other,factory,animal,b}
reloadLuaFile(source)
assert(#objects == 3 and objects[1] == a and objects[2] == other and objects[3] == b)
start()
animal.lineWidth = 0
rows = {other,animal}
reloadLuaFile(source)
assert(#objects == 2)
start()
finish()
assert(reloadLuaFile == load)
start()
local replacement = function() end
reloadLuaFile = replacement
finish()
assert(reloadLuaFile == replacement)
"""
        self.execute_lua(source)

    def test_archive_edit_preserves_original_and_replaces_only_the_stall(self):
        doc = vanilla.import_cells([32,46], [1,1])
        doc["editedZones"] = {
            self.parking["id"]:dict(self.parking["record"], x=8342, width=4, name="police",
                                    properties={"Direction":"W", "FaceDirection":True}),
            self.legacy["id"]:dict(self.legacy["record"], name="Legacy road"),
        }
        (ROOT/"build").mkdir(exist_ok=True)
        with TemporaryDirectory(dir=ROOT/"build") as temp:
            path = Path(temp)
            summary = build(doc, path, lambda message: None)["companions"]
            self.assertEqual((summary["removedZones"],summary["editedZones"],summary["editedReferenceOnly"]),
                             (0,2,1))
            self.assertEqual(json.loads((path/"project.zmap").read_bytes())["editedZones"], doc["editedZones"])
            script = f'{doc["id"]}/42/media/lua/shared/ZMZones_{doc["id"]}.lua'
            with ZipFile(path/"local.zip") as local, ZipFile(path/"Workshop.zip") as workshop:
                source = local.read(script)
                self.assertEqual(source, workshop.read(next(n for n in workshop.namelist() if n.endswith(script))))
                self.assertNotIn(b'Legacy road', source)
                self.assertIn(b'["x"]=8341', source)
                self.assertIn(b'["x"]=8342', source)
                self.assertIn(b'["FaceDirection"]=true', source)
                self.assertNotIn(b'["x"]=8326', source)
                self.assertFalse(any(n.endswith("/objects.lua") for n in local.namelist()))
        vanilla.verify_source(doc)

    def test_lua_replacements_are_atomic_and_survive_reload(self):
        other = next(r for r in self.rows if r["box"] == [134,12,3,5])
        scripts = []
        with TemporaryDirectory() as temp:
            for name, dist in (("Changed","police"), ("Conflict","fire")):
                new = dict(self.parking["record"], name=dist, x=8342, width=4,
                           properties={"Direction":"W", "FaceDirection":True})
                doc = dict(self.doc, id=name, editedZones={self.parking["id"]:new},
                           removedZones=[other["id"]] if name == "Changed" else [])
                zones.install(doc, Path(temp), name, {})
                scripts.append((Path(temp)/f"media/lua/shared/ZMZones_{name}.lua").read_text())
        source = """
local start, finish
Events = {OnLoadedTileDefinitions={Add=function(f) assert(not start) start=f end},
          OnLoadedMapZones={Add=function(f) assert(not finish) finish=f end}}
local maps = {["Muldraugh, KY"]=true, Changed=true}
function getLotDirectories() return {contains=function(self,name) return maps[name] end} end
local rows
local function load(path) objects = rows return path end
reloadLuaFile = load
""" + "\n".join(scripts) + """
local a = {type="ParkingStall", name="", x=8341, y=11802, z=0, width=5, height=3, properties={Direction="E"}}
local b = {type="ParkingStall", name="", x=8326, y=11788, z=0, width=3, height=5, properties={Direction="S"}}
local c = {type="ParkingStall", name="", x=8341, y=11802, z=0, width=5, height=3, properties={Direction="N"}}
local source = "media/maps/Muldraugh, KY/objects.lua"
local function run(list)
    rows = list
    start()
    assert(reloadLuaFile(source) == source)
    finish()
    assert(reloadLuaFile == load)
end
for attempt=1,2 do
    run({b,c,a})
    assert(#objects == 2 and objects[1] == c)
    local new = objects[2]
    assert(new ~= a and new.x == 8342 and new.width == 4 and new.name == "police")
    assert(new.properties.Direction == "W" and new.properties.FaceDirection)
    assert(a.x == 8341 and a.width == 5 and a.properties.Direction == "E")
    new.properties.Direction = nil
    for key in pairs(new) do new[key] = nil end
end
run({b,c})
assert(#objects == 2 and objects[1] == b and objects[2] == c)
run({a,c})
assert(#objects == 2 and objects[1] == a and objects[2] == c)
maps.Conflict = true
run({b,a,c})
assert(#objects == 3 and objects[1] == b and objects[2] == a and objects[3] == c)
maps.Changed = nil
run({b,a,c})
assert(#objects == 3 and objects[1] == b and objects[2].name == "fire" and objects[3] == c)
"""
        self.execute_lua(source)

    def execute_lua(self, source):
        if exe := shutil.which("lua"):
            subprocess.run([exe, "-"], input=source, text=True, check=True)
        elif library := os.environ.get("ZM_TEST_LUA51_DLL"):
            _run_lua51(source.encode(), library)
        else:
            self.skipTest("Optional Lua smoke test requires lua or ZM_TEST_LUA51_DLL.")


def _run_lua51(source, library):
    """Use an explicitly selected local Lua 5.1 runtime for tests without a CLI."""
    import ctypes as c
    lib = c.CDLL(str(Path(library).resolve(strict=True)))
    lib.luaL_newstate.restype = c.c_void_p
    state = c.c_void_p(lib.luaL_newstate())
    if not state.value:
        raise MemoryError("Unable to create Lua state.")
    try:
        lib.luaL_openlibs(state)
        if lib.luaL_loadstring(state, source) or lib.lua_pcall(state, 0, 0, 0):
            lib.lua_tolstring.restype = c.c_char_p
            raise AssertionError(lib.lua_tolstring(state, -1, None))
    finally:
        lib.lua_close(state)
