# SPDX-License-Identifier: MPL-2.0
"""Editable exchange fixtures. These do not launch WorldEd or the game."""
import base64
import gzip
from io import BytesIO
import json
import struct
import unittest
import xml.etree.ElementTree as ET
from zipfile import ZipFile, ZIP_DEFLATED
import zlib

from PIL import Image

import _paths  # noqa: F401
from editor_interchange import cell_tmx, export_project, import_project, layer_keys
from editor_model import starter
from mapper_paths import SHEETS


def bundle(files):
    out = BytesIO()
    with ZipFile(out, "w", ZIP_DEFLATED) as archive:
        for k, v in files.items():
            archive.writestr(k, v)
    return out.getvalue()


def unzip(raw):
    with ZipFile(BytesIO(raw)) as archive:
        return {k: archive.read(k) for k in archive.namelist()}


MAP = b"""<map orientation="isometric" tilewidth="128" tileheight="64" width="2" height="1">
  <tileset name="test" firstgid="1" />
  <layer name="1_Walls" width="2" height="1"><data encoding="csv">0,3</data></layer>
  <objectgroup name="1_RoomDefs">
    <object name="kitchen" x="64" y="0" width="64" height="64"/>
  </objectgroup>
</map>"""

BUILDING = b"""<building version="4" width="2" height="2">
  <user_tiles><tile tile="sheet_09"/></user_tiles>
  <room Name="My room" InternalName="kitchen"/>
  <floor>
    <rooms>1,1,1,0</rooms>
    <tiles layer="Walls">0,0,1,0,0,0,0,1,0</tiles>
    <tiles layer="WallTrim">0,0,1,0,0,0,0,1,0</tiles>
  </floor>
</building>"""

WORLD = b"""<world width="2" height="1" cellFormat="native-256">
  <GenerateLots><worldOrigin origin="43,32"/></GenerateLots>
  <cell x="1" y="0" map="town.tmx"><lot map="lots/house.tbx" x="20" y="24" level="2"/></cell>
</world>"""


class ExchangeTests(unittest.TestCase):
    def test_reference_scene_roundtrip(self):
        doc = starter()
        raw = export_project(doc)
        files = unzip(raw)
        self.assertEqual(import_project("edit.zip", raw), (doc, []))
        world = ET.fromstring(files["world.pzw"])
        self.assertEqual(world.find("cell").get("map"), "cell_0_0.tmx")
        self.assertEqual(world.find("GenerateLots/worldOrigin").get("origin"), ",".join(map(str, doc["origin"])))
        self.assertNotIn("layers", json.loads(files["KnoxDraft.json"]))
        self.assertFalse(any(k.endswith(".png") for k in files))
        cell = ET.fromstring(files["cell_0_0.tmx"])
        self.assertTrue(all(e.get("source").startswith("Tiles/2x/") for e in cell.findall("tileset/image")))
        self.assertEqual(cell.get("orientation"), "levelisometric")
        r = doc["rooms"][0]
        room = cell.find('objectgroup[@name="RoomDefs"][@level="0"]/object')
        self.assertEqual((int(room.get("x")), int(room.get("y"))), (128*r["x"], 64*r["y"]))

    def test_legacy_metadata_keeps_project_identity(self):
        doc = starter()
        doc["name"] = "Earlier project"
        doc["spawn"] = [114, 113, 0]
        files = unzip(export_project(doc))
        self.assertNotIn("ZomboidMapper.json", files)
        self.assertIn(b"KnoxDraft.json", files["README.txt"])
        files["ZomboidMapper.json"] = files.pop("KnoxDraft.json")
        self.assertEqual(import_project("previous.zip", bundle(files)), (doc, []))

        # A malformed current file must fail validation even with valid older metadata.
        files["KnoxDraft.json"] = b"[]"
        with self.assertRaisesRegex(ValueError, "Invalid project metadata"):
            import_project("mixed.zip", bundle(files))

    def test_cell_boundaries_and_sparse_defaults(self):
        doc = starter()
        doc["size"] = [2, 2]
        doc["rooms"].append(dict(name="hall", x=255, y=255, w=4, h=2, z=3))
        doc["layers"]["3_Floor"] = {"256,256": doc["ground"]}
        doc["layers"]["7_Roof"] = {"511,511": doc["ground"]}
        doc["layers"]["6_Windows"] = {}
        doc["layers"]["0_Floor"]["256,257"] = doc["ground"]
        doc["spawn"] = [256, 256, 3]
        doc["heat"].update({"40,50": 253, "63,63": 0})
        raw = export_project(doc)
        self.assertEqual(import_project("edit.zip", raw), (doc, []))
        cell = ET.fromstring(unzip(raw)["cell_1_1.tmx"])
        part = cell.find('objectgroup[@level="3"]/object')
        self.assertEqual((part.get("x"), part.get("width")), ("0", "384"))

    def test_signed_floors_voids_and_gameplay(self):
        doc = starter()
        doc["layers"]["-2_Floor"] = {"121,121": doc["ground"]}
        doc["layers"]["-1_Furniture"] = {"121,121": "fixtures_stairs_01_42"}
        doc["layers"]["0_Floor"].pop("121,121", None)
        doc["voids"] = {"121,121": 1}
        doc["rooms"].append(dict(x=121, y=121, w=2, h=2, z=-2, name="storage"))
        doc["dependencies"] = ["MyBuildings"]
        doc["gameplay"] = [dict(kind="zone", box=[12, 14, 3, 6], value="Forest")]
        doc["publication"] = {"author": "Cottage Studio", "description": "A woodland retreat"}
        payload = export_project(doc)
        result, warnings = import_project("cottage.zip", payload)
        self.assertEqual(result, doc)
        self.assertFalse(warnings)
        files = unzip(payload)
        xml = ET.fromstring(files["cell_0_0.tmx"])
        data = xml.find('layer[@name="Floor"][@level="0"]/data')
        self.assertEqual(int(data.text.split(",")[121+121*256]), 0)
        building, _ = import_project("cellar.tbx", files["buildings/room_002.tbx"])
        self.assertEqual(building["rooms"][0], doc["rooms"][1])
        self.assertEqual(building["layers"]["-2_Floor"], doc["layers"]["-2_Floor"])
        self.assertEqual(building["voids"], doc["voids"])

    def test_native_metadata_and_extreme_layers(self):
        doc = starter()
        doc.update(vanilla=dict(origin=doc["origin"], size=doc["size"], hashes={}, stats={},
                                patterns=[["Stack01", "Stack32"]], order={"31:77,50": 0}))
        doc["layers"].update({"-32_Floor": {"0,0": doc["ground"]},
                              "31_Stack32": {"77,50": "unavailable_sheet_10"},
                              "31_Stack01": {"77,50": "unavailable_sheet_0"}})
        keys = layer_keys(doc)
        self.assertEqual(keys[0], "-32_Floor")
        self.assertEqual(keys[-2:], ("31_Stack01", "31_Stack32"))
        payload = export_project(doc)
        self.assertIn(b"without local mapping art", unzip(payload)["README.txt"])
        self.assertEqual(import_project("native.zip", payload), (doc, []))
        del doc["vanilla"]
        del doc["layers"]["-32_Floor"], doc["layers"]["31_Stack01"], doc["layers"]["31_Stack32"]
        doc["layers"]["2_Floor"] = {"0,0": "unavailable_sheet_10"}
        with self.assertRaisesRegex(ValueError, "Missing mapping tilesheet"):
            export_project(doc)

    def test_standalone_signed_level_boundaries(self):
        raw = MAP.replace(b'orientation="isometric"', b'orientation="levelisometric"').replace(
            b'1_Walls', b'-2_Walls').replace(b'1_RoomDefs', b'8_RoomDefs')
        doc, warnings = import_project("lot.tmx", raw)
        self.assertEqual(doc["layers"]["-2_Walls"], {"1,0": "test_2"})
        self.assertIn("Floor 8 omitted", " ".join(warnings))

    def test_cell_edits_win_over_metadata(self):
        doc = starter()
        doc["layers"]["7_Roof"] = {"0,0": doc["ground"]}
        files = unzip(export_project(doc))
        xml = ET.fromstring(files["cell_0_0.tmx"])
        xml.find("objectgroup/object").set("name", "renovated")
        data = xml.find('layer[@level="7"]/data')
        data.text = "\n0," + data.text.split(",", 1)[1]
        files["cell_0_0.tmx"] = ET.tostring(xml)
        doc["rooms"][0]["name"] = "renovated"
        doc["layers"]["7_Roof"] = {}
        result, warnings = import_project("edit.zip", bundle(files))
        self.assertEqual(result, doc)
        self.assertIn("External TMX room changes", " ".join(warnings))

    def test_standalone_room_snapshot(self):
        doc = starter()
        r = doc["rooms"][0]
        files = unzip(export_project(doc))
        imp, warnings = import_project("snap.tbx", files["buildings/room_001.tbx"])
        self.assertEqual((imp["origin"], imp["rooms"]), (doc["origin"], [r]))
        self.assertIn("provisional spawn", " ".join(warnings))
        for layer, pts in doc["layers"].items():
            for pos, tile in pts.items():
                x, y = map(int, pos.split(","))
                if r["x"] <= x <= r["x"]+r["w"] and r["y"] <= y <= r["y"]+r["h"]:
                    if layer != "0_Floor" or tile != doc["ground"]:
                        self.assertEqual(imp["layers"][layer][pos], tile)

    def test_compiler_source_uses_local_sheets(self):
        xml = ET.fromstring(cell_tmx(starter(), 0, 0))
        sources = [e.get("source") for e in xml.findall("tileset/image")]
        self.assertTrue(sources)
        self.assertTrue(all(path.startswith(SHEETS.as_posix()+"/") for path in sources))
        self.assertTrue(all(e.get("level") is not None for e in xml.findall("layer")))

    def test_pzw_relative_sources_without_metadata(self):
        raw = bundle({"folder/world.pzw": WORLD, "folder/TOWN.tmx": MAP,
                      "folder/lots/house.tbx": BUILDING})
        doc, warnings = import_project("portable.ZIP", raw)
        self.assertEqual(doc["origin"], [43, 32])
        self.assertEqual(doc["size"], [2, 1])
        self.assertEqual(doc["layers"]["1_Walls"], {"260,3": "test_2"})
        self.assertEqual(doc["layers"]["2_Walls"], {"278,24": "sheet_9", "277,26": "sheet_9"})
        self.assertEqual(len(doc["rooms"]), 3)
        self.assertEqual(doc["rooms"][0], dict(name="kitchen", x=260, y=3, w=1, h=1, z=1))
        self.assertIn("WallTrim", " ".join(warnings))
        self.assertIn("flattened", " ".join(warnings))

    def test_absolute_worlded_paths_resolve_only_inside_zip(self):
        xml = WORLD.replace(b"town.tmx", b"C:/my-map/town.tmx").replace(
            b"lots/house.tbx", b"C:/my-map/lots/house.tbx")
        with self.assertRaisesRegex(ValueError, "Missing .*town.tmx"):
            import_project("world.pzw", xml)
        raw = bundle({"world.pzw": xml, "town.tmx": MAP, "house.tbx": BUILDING})
        doc, warnings = import_project("portable.zip", raw)
        self.assertIn("resolved by filename", " ".join(warnings))
        self.assertEqual(doc["layers"]["1_Walls"], {"260,3": "test_2"})

    def test_unconverted_worlded_terrain(self):
        xml = b"""<world width="1" height="1" cellFormat="native-256">
          <bmp path="terrain.bmp" x="0" y="0" width="1" height="1" />
          <cell x="0" y="0" map="" />
        </world>"""
        image = Image.new("RGB", (256, 256), (117, 117, 47))
        image.putpixel((22, 45), (100, 100, 100))
        data = BytesIO()
        image.save(data, format="BMP")
        raw = bundle({"world.pzw": xml, "terrain.bmp": data.getvalue()})
        doc, warnings = import_project("portable.zip", raw)
        self.assertEqual(doc["layers"]["0_Floor"], {"22,45": "blends_street_01_80"})
        self.assertIn("Vegetation masks", " ".join(warnings))

    def test_tbx_irregular_room_and_wall_border(self):
        doc, warnings = import_project("house.tbx", BUILDING)
        self.assertEqual(doc["rooms"], [dict(name="kitchen", x=127, y=127, w=2, h=1, z=0),
                                        dict(name="kitchen", x=127, y=128, w=1, h=1, z=0)])
        self.assertEqual(doc["layers"]["0_Walls"], {"129,127": "sheet_9", "128,129": "sheet_9"})
        self.assertIn("WallTrim", " ".join(warnings))

    def test_layer_encodings(self):
        pair = struct.pack("<II", 0, 3)
        for codec, pack in [("", bytes), ("gzip", gzip.compress), ("zlib", zlib.compress), ("XML", None)]:
            with self.subTest(codec=codec):
                root = ET.fromstring(MAP)
                data = root.find("layer/data")
                data.clear()
                if pack:
                    data.set("encoding", "base64")
                    if codec:
                        data.set("compression", codec)
                    data.text = base64.b64encode(pack(pair)).decode()
                else:
                    for gid in ("0", "3"):
                        ET.SubElement(data, "tile", gid=gid)
                doc, _ = import_project("small.tmx", ET.tostring(root))
                self.assertEqual(doc["layers"]["1_Walls"], {"4,3": "test_2"})

    def test_unrecognized_layers_are_reported(self):
        doc, warnings = import_project("map.tmx", MAP.replace(b"1_Walls", b"1_Walls3"))
        self.assertEqual(doc["layers"], {})
        self.assertIn("Walls3", " ".join(warnings))

    def test_reject_unsafe_or_unrepresentable_inputs(self):
        for filename, raw, error in [
            ("world.pzw", WORLD, "Upload a ZIP"),
            ("world.pzw", WORLD.replace(b"native-256", b"legacy"), "native-256"),
            ("world.pzw", WORLD.replace(b"town.tmx", b"../map.tmx"), "relative"),
            ("bad.zip", bundle({"../town.tmx": MAP}), "Unsafe"),
            ("bad.zip", bundle({"town.tmx": MAP, "TOWN.tmx": MAP}), "duplicate"),
            ("bad.tmx", b"<!DOCTYPE map>" + MAP, "DTD"),
            ("bad.tmx", MAP.replace(b"0,3", b"1,2,3"), "CSV"),
            ("bad.tmx", MAP.replace(b"0,3", b"0,2147483650"), "flipped"),
            ("bad.tmx", MAP.replace(b'name="test"', b'source="file.tsx"'), "TSX"),
            ("bad.tmx", MAP.replace(b'width="2"', b'width="300"'), "dimensions"),
            ("bad.tbx", BUILDING.replace(b"sheet_09", b"../sheet_09"), "tile ID"),
            ("bad.tbx", BUILDING.replace(b"1,1,1,0", b"1,1,1,2"), "room id")
        ]:
            with self.subTest(filename=filename, error=error), self.assertRaisesRegex(ValueError, error):
                import_project(filename, raw)

    def test_excess_packed_data_is_rejected(self):
        raw = MAP.replace(b'encoding="csv">0,3',
                          b'encoding="base64" compression="zlib">' + base64.b64encode(zlib.compress(bytes(10240))))
        with self.assertRaises(ValueError):
            import_project("bad.tmx", raw)
