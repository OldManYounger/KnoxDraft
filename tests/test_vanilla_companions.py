# SPDX-License-Identifier: MPL-2.0
"""Read-only native overlays. Inspect generated data without invoking game scripts."""
from hashlib import sha256
from pathlib import Path
from struct import unpack_from
from tempfile import TemporaryDirectory
from unittest import TestCase
from unittest.mock import Mock
from zipfile import ZipFile
import xml.etree.ElementTree as ET

from PIL import Image, ImageChops

import _paths  # noqa: F401
from cell_reader import Room, read_cell
from editor_export import _map_files, build
from editor_model import ROOT
from map_features import write_features
import vanilla
from vanilla_companions import _binary, write_companions
from vanilla_export import _header as encode_header
from vanilla_runtime import runtime_pair


def generated(doc, data):
    rows = ["objects = {"]
    write_features(doc, data, rows, [1, 2, 0])
    return "\n".join([*rows, "}"])


class CompanionTests(TestCase):
    @classmethod
    def setUpClass(cls):
        cls.base = vanilla.import_cells([35, 35], [2, 1])

    def setUp(self):
        builds = ROOT/"build"
        builds.mkdir(exist_ok=True)
        tmp = TemporaryDirectory(dir=builds)
        self.addCleanup(tmp.cleanup)
        self.data = Path(tmp.name)
        self.doc = dict(self.base)

    def tearDown(self):
        vanilla.verify_source(self.base)

    def companions(self, entries):
        self.doc["gameplay"] = entries
        return write_companions(self.doc, self.data, generated(self.doc, self.data), _map_files)

    def test_stock_rooms_do_not_hide_vanilla_maps_or_zones(self):
        self.assertTrue(self.doc["rooms"])
        writer = Mock()
        result = write_companions(self.doc, self.data, "objects = {\n}\n", writer)
        writer.assert_not_called()
        self.assertEqual(result["zones"], "inherited")
        self.assertEqual(result["worldmap"], "inherited")
        self.assertEqual(result["streets"], "inherited")
        self.assertEqual(result["biomeOverrides"], [])
        self.assertEqual(list(self.data.iterdir()), [])

    def test_only_additive_rectangle_data_for_a_new_zone(self):
        result = self.companions([dict(kind="zone", value="TownZone", box=[259, 15, 9, 4])])
        self.assertEqual(result["zoneRecords"], 1)
        self.assertEqual(result["worldmap"], "inherited")
        self.assertEqual([p.name for p in self.data.iterdir()], ["regions.lua"])
        self.assertEqual((self.data/"regions.lua").read_text(),
                         'regions = {\n    { name = "", type = "TownZone", x = 9219, y = 8975, '
                         'z = 0, width = 9, height = 4 },\n}\n')

    def test_cross_cell_map_preserves_native_features_forests_and_legacy_geometry(self):
        result = self.companions([dict(kind="map", value="water", box=[251, 99, 10, 5])])
        self.assertEqual(result["mapCells"], 2)
        self.assertEqual(result["addedFeatures"], 2)
        self.assertGreater(result["nativeFeatures"], 0)
        self.assertGreater(result["forestFeatures"], 0)
        for file in ("worldmap.xml", "worldmap-forest.xml"):
            native = file+".bin"
            source_words, source = _binary(vanilla.SOURCE/native, {(35, 35), (36, 35)})
            words, patched = _binary(self.data/native)
            self.assertEqual(source_words, words[:len(source_words)])
            self.assertEqual(set(source), set(patched))
            if file == "worldmap-forest.xml":
                self.assertEqual(patched, source)
                continue
            for pos, (n, original) in source.items():
                count, features = patched[pos]
                self.assertEqual(count, n+1)
                self.assertTrue(features.startswith(original))
                extra = unpack_from("<hBh8hBhh", features, len(original))
                self.assertEqual(words[extra[0]], b"Polygon")
                self.assertEqual((words[extra[-2]], words[extra[-1]]), (b"water", b"river"))
                self.assertEqual(extra[3:7], (251, 99, 256, 99) if pos[0] == 35 else (0, 99, 5, 99))
            # Both native cells straddle a single 300-square legacy map cell.
            root = ET.parse(self.data/file)
            self.assertEqual(len(root.findall("cell")), 1)
            cell = root.find("cell")
            self.assertEqual(cell.attrib, {"x": "30", "y": "30"})
            self.assertEqual(cell.findall("feature")[-1].find("properties/property").attrib,
                             {"name": "water", "value": "river"})
            wanted = b'<cell x="30" y="30">'
            stock = (vanilla.SOURCE/file).read_bytes()
            start = stock.index(wanted)
            count = stock[start:stock.index(b"</cell>", start)].count(b"<feature>")
            self.assertEqual(len(cell.findall("feature")), count+1)

    def test_new_room_generates_only_one_polygon_and_keeps_neighbor_inherited(self):
        self.doc["rooms"] = [*self.doc["rooms"], dict(name="shed", x=280, y=100, w=5, h=4, z=0)]
        result = self.companions([])
        self.assertEqual(result["addedFeatures"], 1)
        for filename in ("worldmap.xml.bin", "worldmap-forest.xml.bin"):
            _, records = _binary(self.data/filename)
            self.assertEqual(set(records), {(36, 35)})

    def test_street_and_biome_overrides_preserve_unedited_pixels(self):
        result = self.companions([dict(kind="street", box=[100, 70, 25, 5], value="New Road"),
                                  dict(kind="biome", box=[1, 2, 3, 4], value="96")])
        self.assertEqual(result["streets"], "additive")
        self.assertEqual(result["worldmap"], "inherited")
        self.assertEqual(result["biomeOverrides"], ["biomemap_35_35.png"])
        road = ET.parse(self.data/"streets.xml").find("street")
        self.assertEqual(road.get("name"), "New Road")
        self.assertEqual(road.find("points/point").attrib, {"x": "9060.0", "y": "9032.5"})
        image = Path("maps/biomemap_35_35.png")
        with Image.open(vanilla.SOURCE/image) as original, Image.open(self.data/image) as saved:
            expected = original.convert("RGB")
            expected.paste((96, 96, 96), (1, 2, 4, 6))
            self.assertIsNone(ImageChops.difference(expected, saved.convert("RGB")).getbbox())

    def test_untrusted_zone_input_is_never_copied_into_a_script(self):
        for forged in ('objects = {\n}\nprint("forged")', 'objects = {\nreloadLuaFile("x")\n}',
                       'objects = {\n    { name = "", type = "Forged", x = 1, y = 2, z = 0, width = 1, height = 2 },\n}'):
            with self.assertRaises(ValueError):
                write_companions(self.doc, self.data, forged, _map_files)
        self.assertFalse((self.data/"regions.lua").exists())

    def test_integrated_mod_packaging_keeps_native_layers_and_inherited_parent(self):
        self.doc["gameplay"] = [dict(kind="parking", box=[15, 30, 3, 5], value="E")]
        result = build(self.doc, self.data, lambda _: None)
        self.assertEqual(result["companions"]["zoneRecords"], 1)
        folder = self.doc["id"]+"/common/media/maps/"+result["map"]+"/"
        with ZipFile(self.data/"local.zip") as archive:
            self.assertIn(b"lots=Muldraugh, KY", archive.read(folder+"map.info"))
            self.assertNotIn(folder+"objects.lua", archive.namelist())
            self.assertIn(b'Direction = "E"', archive.read(folder+"regions.lua"))
            for name in ("worldmap.xml", "worldmap-forest.xml", "worldmap.xml.bin", "worldmap-forest.xml.bin"):
                self.assertIn(folder+name, archive.namelist())
            self.assertEqual(result["native"]["identical"], 6)
            self.assertCountEqual(result["inheritedHeaders"], ["35_35", "36_35"])
            for x in (35, 36):
                # The verified source-format lots and the game overlay serve
                # different purposes. Only the game overlay omits inherited rooms.
                key = f"{x}_35"
                name = key+".lotheader"
                canonical = (self.data/"lots"/name).read_bytes()
                self.assertEqual(canonical, (vanilla.SOURCE/name).read_bytes())
                self.assertNotEqual(archive.read(folder+name), canonical)
                expected = read_cell(self.data/"lots", x, 35)
                self.assertTrue(expected.rooms and expected.buildings)
                expected.rooms, expected.buildings = [], []
                runtime = self.data/"local"/folder
                self.assertEqual(read_cell(runtime, x, 35), expected)
                for file in (name, f"world_{key}.lotpack", f"chunkdata_{key}.bin"):
                    self.assertEqual(archive.read(folder+file), (runtime/file).read_bytes())


class RuntimePairTests(TestCase):
    def setUp(self):
        builds = ROOT/"build"
        builds.mkdir(exist_ok=True)
        tmp = TemporaryDirectory(dir=builds)
        self.addCleanup(tmp.cleanup)
        self.job = Path(tmp.name)
        self.lots = self.job/"lots"
        self.lots.mkdir()

    def stage(self, x, y, *, origin=None, size=None):
        # Stage only the cell being tested even for multi-directory coverage tests.
        key = f"{x}_{y}"
        hashes = {}
        for name in (key+".lotheader", "world_"+key+".lotpack", "chunkdata_"+key+".bin"):
            data = (vanilla.SOURCE/name).read_bytes()
            hashes[name] = sha256(data).hexdigest()
            (self.lots/name).write_bytes(data)
        return dict(origin=origin or [x, y], size=size or [1, 1], vanilla=dict(hashes=hashes))

    def assert_inheritance(self, x, y, doc, footprint=None):
        before = read_cell(self.lots, x, y)
        native = f"{x}_{y}"
        header, pack = runtime_pair(doc, self.job, x, y, footprint=footprint)
        self.assertTrue(before.rooms and before.buildings)
        dest = self.job/native
        dest.mkdir()
        (dest/(native+".lotheader")).write_bytes(header)
        (dest/f"world_{native}.lotpack").write_bytes(pack)
        collision = f"chunkdata_{native}.bin"
        (dest/collision).write_bytes((self.lots/collision).read_bytes())
        actual = read_cell(dest, x, y)
        before.rooms, before.buildings = [], []
        self.assertEqual(before, actual)
        for name, digest in doc["vanilla"]["hashes"].items():
            self.assertEqual(sha256((self.lots/name).read_bytes()).hexdigest(), digest)
        return pack

    def test_high_rise_remaps_all_room_indices_without_changing_sprites(self):
        doc = self.stage(49, 6)
        pack = self.assert_inheritance(49, 6, doc)
        original = (self.lots/"world_49_6.lotpack").read_bytes()
        self.assertEqual(len(original), len(pack))
        self.assertEqual(original[:8204], pack[:8204])
        pos = 8204
        remapped = 0
        while pos < len(original):
            count, room = unpack_from("<ii", original, pos)
            if count > 0 and room >= 0:
                self.assertEqual(unpack_from("<ii", pack, pos), (count, -1))
                remapped += 1
            pos += 8 if count == -1 else 4*(count+1)
        self.assertGreater(remapped, 0)

    def test_mixed_priority_requires_separate_directories(self):
        doc = self.stage(49, 6, origin=[48, 5], size=[2, 2])
        with self.assertRaisesRegex(ValueError, "only some vanilla buildings"):
            runtime_pair(doc, self.job, 49, 6)
        self.assert_inheritance(49, 6, doc, footprint={(49, 5), (49, 6)})
        with self.assertRaisesRegex(ValueError, "outside the runtime"):
            runtime_pair(doc, self.job, 49, 6, footprint={(48, 5), (48, 6)})

    def test_fully_covered_legacy_building_anchors_keep_native_metadata(self):
        doc = self.stage(48, 6, origin=[48, 5], size=[2, 2])
        header, pack = runtime_pair(doc, self.job, 48, 6)
        self.assertEqual(header, (self.lots/"48_6.lotheader").read_bytes())
        self.assertEqual(pack, (self.lots/"world_48_6.lotpack").read_bytes())

    def test_unoccupied_native_cell_has_no_metadata_to_strip(self):
        doc = self.stage(43, 32)
        header, pack = runtime_pair(doc, self.job, 43, 32)
        self.assertEqual(header, (self.lots/"43_32.lotheader").read_bytes())
        self.assertEqual(pack, (self.lots/"world_43_32.lotpack").read_bytes())

    def test_rejects_changed_source_hash_and_new_building_in_inherited_cell(self):
        doc = self.stage(35, 35)
        bad = dict(doc, vanilla=dict(hashes={"35_35.lotheader": "0"*64}))
        with self.assertRaisesRegex(ValueError, "changed"):
            runtime_pair(bad, self.job, 35, 35)
        cell = read_cell(self.lots, 35, 35)
        cell.buildings.append([len(cell.rooms)])
        cell.rooms.append(Room("shed", 0, [(4, 4, 2, 2)], []))
        (self.lots/"35_35.lotheader").write_bytes(encode_header(cell))
        with self.assertRaisesRegex(ValueError, "reuse inherited"):
            runtime_pair(doc, self.job, 35, 35)
