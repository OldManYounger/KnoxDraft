# SPDX-License-Identifier: MPL-2.0
"""Packaging and launch checks. Set ZM_TEST_WORLDED=1 for the native compiler."""
import json
import os
from pathlib import Path
from struct import pack, unpack_from
from tempfile import TemporaryDirectory
from unittest import TestCase, skipUnless
from unittest.mock import patch
import xml.etree.ElementTree as ET
from zipfile import ZipFile

import _paths  # noqa: F401
import editor_export as exporter
from editor_model import starter


def blank():
    return dict(version=1, name="Map Test", id="ZM_MapTest", origin=[1, 2], size=[1, 1],
                ground="blends_natural_01_32", layers={}, spawn=[2, 3, 0],
                rooms=[], roads=[[20, 12, 50, 6]], parking=[[30, 26, 3, 5]], heat={})


def grass_cell(pzw, count):
    """Simulate only the command-line step. Exercise the real independent reader."""
    lots = pzw.parent/"lots"
    header = (pack("<4sii", b"LOTH", 1, 1) + b"blends_natural_01_32\n"
              + pack("<6i", 8, 8, 0, 0, 0, 0) + bytes(1024))
    offsets = pack("<1024Q", *(8204 + 768*i for i in range(1024)))
    data = pack("<4sii", b"LOTP", 1, 1024) + offsets + pack("<iii", 2, -1, 0)*65536
    (lots/"1_2.lotheader").write_bytes(header)
    (lots/"world_1_2.lotpack").write_bytes(data)
    (lots/"chunkdata_1_2.bin").write_bytes(b"\x00\x01"+bytes(1024))


class EditorExportTest(TestCase):
    def setUp(self):
        temp = TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.root = Path(temp.name).resolve()
        self.folder = self.root/"build/editor/job"
        self.folder.mkdir(parents=True)
        self.doc = blank()
        for mock in (patch.object(exporter, "ROOT", self.root),
                     patch.object(exporter, "GAME", self.root),
                     patch.object(exporter, "_compile", grass_cell)):
            mock.start()
            self.addCleanup(mock.stop)

    def export(self):
        self.proof = {}
        return exporter.build(self.doc, self.folder, lambda _: None, proof=self.proof)

    def test_local_and_workshop_zip(self):
        result = self.export()
        self.assertEqual(json.loads((self.folder/"project.zmap").read_bytes()), self.doc)
        self.assertEqual(result, dict(cells=1, squares=65536, tiles=1, rooms=0,
                                      id="ZM_MapTest", map="Map Test, KY", spawn=[258, 515, 0]))
        prefix = "ZM_MapTest/common/media/maps/Map Test, KY/"
        with ZipFile(self.folder/"local.zip") as local, ZipFile(self.folder/"Workshop.zip") as item:
            self.assertIn(b"visibility=private\n", item.read("ZM_MapTest/workshop.txt"))
            self.assertIn("ZM_MapTest/preview.png", item.namelist())
            self.assertEqual(len(local.namelist()), 11)
            for name in local.namelist():
                self.assertEqual(local.read(name), item.read("ZM_MapTest/Contents/mods/"+name))
            self.assertIn(b"posX = 258, posY = 515, posZ = 0", local.read(prefix+"spawnpoints.lua"))
            objects = local.read(prefix+"objects.lua")
            self.assertIn(b'ParkingStall", x = 286, y = 538', objects)
            self.assertIn(b'Nav", x = 276, y = 524', objects)
            xml = ET.fromstring(local.read(prefix+"worldmap.xml"))
            self.assertEqual(len(xml.findall("cell/feature")), 3)  # road crosses legacy x=300
            binary = local.read(prefix+"worldmap.xml.bin")
            self.assertEqual(unpack_from("<4s5i", binary), (b"IGMB", 2, 256, 1, 1, 6))
            self.assertEqual(unpack_from("<iii", binary, len(binary)-2*26-12), (1, 2, 2))

    def test_spawn_and_zones_without_rooms(self):
        self.doc.update(roads=[], parking=[])
        self.export()
        data = self.folder/"local/ZM_MapTest/common/media/maps/Map Test, KY"
        self.assertEqual((data/"objects.lua").read_text(), "objects = {\n}\n")
        self.assertEqual(unpack_from("<i", (data/"worldmap.xml.bin").read_bytes(), -4), (-1,))

    def test_binary_clips_cross_cell_rectangles_in_row_order(self):
        self.doc.update(size=[2, 2], roads=[[250, 250, 20, 8]], parking=[])
        exporter._map_files(self.doc, self.folder)
        binary = (self.folder/"worldmap.xml.bin").read_bytes()
        start = len(binary) - 4*38
        expected = [(1, 2, 250, 250, 256, 256), (2, 2, 0, 250, 14, 256),
                    (1, 3, 250, 0, 256, 2), (2, 3, 0, 0, 14, 2)]
        for i, (x, y, left, top, right, bottom) in enumerate(expected):
            record = unpack_from("<iiihBh8hBhh", binary, start + i*38)
            self.assertEqual(record, (x, y, 1, 0, 1, 4, left, top, right, top,
                                      right, bottom, left, bottom, 1, 1, 2))

    @patch("editor_export.subprocess.Popen")
    def test_isolated_launch_and_integrity(self, popen):
        self.export()
        (self.root/"ProjectZomboid64.exe").touch()
        popen.return_value.pid = 123
        with patch.object(Path, "home", side_effect=AssertionError("Unexpected player profile lookup")):
            profile = exporter.launch(self.folder, self.doc["id"], self.proof)
        self.assertEqual(profile["pid"], 123)
        path = Path(profile["path"])
        self.assertEqual(path.parent, self.root/"test-environment")
        self.assertEqual(popen.call_args.args[0][1:], [f"-cachedir={path}", "-nosteam", "-modfolders", "mods"])
        self.assertIn("mod = ZM_MapTest,", (path/"mods/default.txt").read_text())
        self.assertTrue((path/"mods/reset-mods-42_00.txt").is_file())
        options = (path/"options.ini").read_text().splitlines()
        self.assertIn("version=8", options)
        self.assertFalse(any(line.startswith("termsOfServiceVersion=") for line in options))
        self.assertFalse((path/"mods/ZMPlaytest").exists())
        self.assertEqual(exporter._digests(path/"mods/ZM_MapTest"),
                         json.loads((self.folder/"checks.json").read_text())["sha256"])
        (self.folder/"local/ZM_MapTest/42/mod.info").write_text("changed")
        # Changing the adjacent report too cannot authorize a modified package.
        report = json.loads((self.folder/"checks.json").read_bytes())
        report["sha256"] = exporter._digests(self.folder/"local/ZM_MapTest")
        (self.folder/"checks.json").write_text(json.dumps(report))
        with self.assertRaisesRegex(ValueError, "changed"):
            exporter.launch(self.folder, self.doc["id"], self.proof)
        self.assertEqual(popen.call_count, 1)

    def test_probe_reads_only_explicit_terms_setting(self):
        if __package__:
            from . import playtest
        else:
            import playtest
        profile = self.root/"probe"
        profile.mkdir()
        source = self.root/"options.ini"
        source.write_text("termsOfServiceVersion=3\nlanguage=XX\nusername=Private\n")
        with patch.dict(os.environ, ZM_TEST_OPTIONS_INI=""), patch.object(
                Path, "home", side_effect=AssertionError("Unexpected player profile lookup")):
            playtest.stage(profile, None)
            fresh = (profile/"options.ini").read_text().splitlines()
            self.assertFalse(any(line.startswith("termsOfServiceVersion=") for line in fresh))
            os.environ["ZM_TEST_OPTIONS_INI"] = str(source)
            playtest.stage(profile, None)
            self.assertEqual((profile/"options.ini").read_text().splitlines(),
                             [*fresh, "termsOfServiceVersion=3"])
            os.environ["ZM_TEST_OPTIONS_INI"] = "options.ini"
            with self.assertRaisesRegex(ValueError, "absolute path"):
                playtest.stage(profile, None)

    def test_observers_are_staged_only_in_disposable_profiles(self):
        import playtest

        mod = self.folder / "local/ZM_MapTest"
        (mod / "42").mkdir(parents=True)
        (mod / "42/mod.info").write_text("id=ZM_MapTest\n")
        (self.folder / "Workshop/ZM_MapTest").mkdir(parents=True)
        cfg = dict.fromkeys(playtest.KEYS, 1)
        cfg.update(id=mod.name, map="Map Test, KY", room="kitchen",
                   markerTile="marker", nativeCheck=True, roomCheck=True)
        (mod.parent / "probe.json").write_text(json.dumps(cfg))
        source = (playtest.PROBES / "playtest.lua").read_text(encoding="utf-8")
        self.assertTrue(source.strip())
        with patch.object(playtest, "ROOT", self.root), patch.dict(os.environ, ZM_TEST_OPTIONS_INI=""):
            for mode, args in (("control", dict(mod=None, control=True)),
                               ("heat", dict(mod=None, heat=[8, 8, 8, 8])),
                               ("rooms", dict(mod=mod))):
                with self.subTest(mode=mode):
                    profile = self.root / mode
                    profile.mkdir()
                    playtest.stage(profile, **args)
                    observer = profile / "mods/ZMPlaytest/42/media/lua/client/ZMPlaytest.lua"
                    script = observer.read_text(encoding="utf-8")
                    self.assertIn("local cfg = {", script)
                    self.assertTrue(script.endswith(source))
                    self.assertEqual("local function roomChecks(" in script, mode == "rooms")
        self.assertFalse(list(mod.rglob("*.lua")))

    def test_no_overwrite_or_escape(self):
        with self.assertRaisesRegex(ValueError, "build directory"):
            exporter.build(self.doc, self.root, print)
        (self.folder/"marker").touch()
        with self.assertRaisesRegex(ValueError, "empty build folder"):
            self.export()

    def test_changed_ground_stops_zip(self):
        self.doc["ground"] = "blends_natural_01_37"
        with self.assertRaisesRegex(ValueError, "tile stack differs"):
            self.export()
        self.assertFalse((self.folder/"local.zip").exists())

    def test_changed_heat_stops_zip(self):
        self.doc["heat"] = {"17,4": 42}
        with self.assertRaisesRegex(ValueError, "Heatmap mismatch"):
            self.export()
        self.assertFalse((self.folder/"Workshop.zip").exists())


@skipUnless(os.environ.get("ZM_TEST_WORLDED") == "1", "Set ZM_TEST_WORLDED=1 for native export")
class NativeEditorExportTest(TestCase):
    def test_starter_and_cross_cell_edits(self):
        doc = starter()
        doc["size"] = [2, 2]
        doc["heat"].update({"36,4":37, "63,63":121})
        doc["layers"]["0_Floor"]["256,255"] = "floors_interior_tilesandwood_01_45"
        doc["layers"]["7_Floor"] = {"256,256":"floors_interior_tilesandwood_01_45"}
        doc["rooms"].append(dict(name="bedroom", x=257, y=257, w=2, h=3, z=0))
        doc["roads"].append([250, 80, 30, 190])
        builds = exporter.ROOT/"build"
        builds.mkdir(exist_ok=True)
        with TemporaryDirectory(dir=builds) as temp:
            folder = Path(temp)
            result = exporter.build(doc, folder, print)
            self.assertEqual((result["cells"], result["rooms"]), (4, 2))
            self.assertGreater(result["squares"], 4*65536)
            with ZipFile(folder/"local.zip") as archive:
                main = f'{doc["id"]}/common/media/maps/{result["map"]}/'
                self.assertEqual(sum(n.startswith(main) and n.endswith(".lotheader")
                                     for n in archive.namelist()), 4)
                self.assertEqual(result["heatChanges"]["chunks"], sum(bool(v) for v in doc["heat"].values()))
                self.assertIn(f'{doc["id"]}/42/media/lua/shared/ZMHeat_{doc["id"]}.lua', archive.namelist())
