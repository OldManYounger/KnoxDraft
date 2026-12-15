# SPDX-License-Identifier: MPL-2.0
"""Native project safety, save recovery, and spawn checks against the B42 catalog."""
import os
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest import TestCase
from unittest.mock import patch

import _paths  # noqa: F401
from editor_assets import catalog
from editor_model import Store, check, starter, validate


def project(**changes):
    doc = dict(version=1, name="Test", id="ZM_Test", origin=[1, 1], size=[1, 1],
               spawn=[5, 6, 0], ground="blends_natural_01_32", layers={},
               rooms=[], roads=[], parking=[], heat={})
    doc.update(changes)
    return doc


class StoreTests(TestCase):
    key = "a1"*16

    def setUp(self):
        tmp = TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.store = Store(Path(tmp.name)/"projects")
        self.manual = self.store.path(self.key)
        self.auto = self.store.path(self.key, True)

    def test_startup_never_opens_a_draft_without_a_manual_save(self):
        self.assertNotIn("project",self.store.resume())
        self.store.save(self.key,project(name="Draft"),True)
        result=self.store.resume()
        self.assertNotIn("project",result)
        self.assertTrue(result["draftAvailable"])
        other="b"*32
        self.store.save(other,project(name="Saved"))
        os.utime(self.store.path(other),(100,100))
        result=self.store.resume()
        self.assertEqual(result["key"],other)
        self.assertTrue(result["draftAvailable"])
        self.assertFalse(result["recovery"])

    def test_startup_reads_only_the_latest_candidate_and_preserves_manual_save(self):
        for i in range(9):
            key=f"{i:032x}"
            self.store.save(key,project(name=f"Map {i}"))
            os.utime(self.store.path(key),(100+i,100+i))
        with patch.object(self.store,"load",wraps=self.store.load) as load:
            result=self.store.resume()
            load.assert_called_once_with(key,False)
            self.assertEqual(result["project"]["name"],"Map 8")
        self.store.save(key,project(name="Later"),True)
        before=self.store.path(key).read_bytes()
        result=Store(self.store.folder).resume()
        self.assertTrue(result["recovery"])
        self.assertEqual(result["project"]["name"],"Later")
        self.assertEqual(before,self.store.path(key).read_bytes())
        os.utime(self.store.path(key,True),(108,108))
        self.assertFalse(self.store.resume()["recovery"])

    def test_last_opened_project_survives_restart_and_missing_files(self):
        other="b"*32
        self.store.save(self.key,project(name="First"))
        self.store.save(other,project(name="Second"))
        os.utime(self.manual,(100,100))
        os.utime(self.store.path(other),(200,200))
        view=dict(x=18.5,y=20.5,floor=2,scale=55.2,iso=False)
        self.store.remember(self.key,view)
        fresh=Store(self.store.folder)
        result=fresh.resume()
        self.assertEqual((result["key"],result["view"]),(self.key,view))
        self.assertEqual(self.manual.stat().st_mtime,100)
        self.assertEqual(len(fresh.listing()),2)
        self.manual.unlink()
        result=fresh.resume()
        self.assertEqual(result["key"],other)
        self.assertIsNone(result["view"])

    def test_damaged_recent_files_fall_back_without_rewriting_them(self):
        other="b"*32
        self.store.save(other,project(name="Older"))
        os.utime(self.store.path(other),(100,100))
        self.store.save(self.key,project())
        self.auto.write_bytes(b"broken recovery")
        os.utime(self.manual,(200,200))
        (self.store.folder/"last-view.json").write_bytes(b"{")
        result=self.store.resume()
        self.assertEqual(result["key"],self.key)
        self.assertTrue(result["skipped"])
        self.assertFalse(result["recovery"])
        self.manual.write_bytes(b"broken manual")
        self.assertEqual(self.store.resume()["key"],other)
        self.assertEqual(self.manual.read_bytes(),b"broken manual")
        self.assertEqual(self.auto.read_bytes(),b"broken recovery")
        self.store.path(other).unlink()
        self.assertNotIn("project",self.store.resume())

    def test_view_is_checked_and_cannot_redirect_project_storage(self):
        self.store.save(self.key,project())
        view=dict(x=22,y=4,floor=0,scale=70,iso=True)
        for patch_fields in (dict(scale=0),dict(iso="yes"),dict(x=float("inf")),dict(y=-1),
                             dict(floor=True),dict(path="other.zmap")):
            with self.assertRaises(ValueError):
                self.store.remember(self.key,{**view,**patch_fields})
        with self.assertRaises(ValueError):
            self.store.remember("../bad",view)
        self.store.remember("b"*32,view)
        self.assertEqual(list(self.store.folder.iterdir()),[self.manual])

    def test_recovery_never_overwrites_manual(self):
        doc = project()
        edited = project(name="Latest")
        self.store.save(self.key, doc)
        self.store.save(self.key, edited, True)
        self.assertEqual(self.store.load(self.key), doc)
        self.assertEqual(self.store.load(self.key, True), edited)
        os.utime(self.manual, (1600000000, 1600000000))
        self.assertEqual([(r["name"], r["recovery"]) for r in self.store.listing()],
                         [("Latest", True), ("Test", False)])
        self.store.save(self.key, edited)
        os.utime(self.auto, (1600000000, 1600000000))
        self.assertEqual([r["recovery"] for r in self.store.listing()], [False])

    def test_corrupt_manual_does_not_hide_recovery(self):
        self.store.save(self.key, project(), True)
        self.assertTrue(self.store.listing()[0]["recovery"])
        os.utime(self.auto, (1600000000, 1600000000))
        self.manual.write_bytes(b'{"version":1')
        (self.store.folder/"other.zmap").write_bytes(self.auto.read_bytes())
        (self.store.folder/(self.key+".extra.zmap")).write_bytes(self.auto.read_bytes())
        with self.assertRaises(ValueError):
            self.store.load(self.key)
        rows = self.store.listing()
        self.assertEqual([(r["key"], r["recovery"]) for r in rows], [(self.key, True)])
        self.assertEqual(self.store.load(self.key, True), project())

    def test_failed_write_keeps_manual_and_removes_temp(self):
        self.store.save(self.key, project())
        with patch("editor_model.os.replace", side_effect=PermissionError), self.assertRaises(PermissionError):
            self.store.save(self.key, project(name="Changed"))
        self.assertEqual(self.store.load(self.key), project())
        self.assertEqual(list(self.store.folder.iterdir()), [self.manual])

    def test_size_limits_applied_on_save_and_load(self):
        self.store.save(self.key, project())
        with patch("editor_model.MAX_BYTES", 32):
            with self.assertRaisesRegex(ValueError, "exceeds"):
                self.store.load(self.key)
            with self.assertRaisesRegex(ValueError, "exceeds"):
                self.store.save(self.key, project(), True)
            self.assertEqual(self.store.listing(), [])
        self.assertFalse(self.auto.exists())

    def test_strict_storage_keys(self):
        for bad in (None, False, [], "", self.key.upper(), self.key+".auto",
                    "../"+self.key, self.key+"\n", "b"*33, r"C:\Windows\win.ini"):
            with self.subTest(key=bad), self.assertRaises(ValueError):
                self.store.save(bad, project())
        with self.assertRaises(ValueError):
            self.store.save(self.key, project(), "false")
        self.assertEqual(list(self.store.folder.iterdir()), [])

    def test_redirected_file_or_directory_is_rejected(self):
        # Simulate filesystem links without requiring Windows symlink privileges.
        resolve = Path.resolve
        for target in (self.manual, self.store.folder):
            def redirected(path):
                return target.with_name("elsewhere") if path == target else resolve(path)
            with self.subTest(target=target), patch.object(Path, "resolve", redirected):
                with self.assertRaisesRegex(ValueError, "storage"):
                    self.store.save(self.key, project())
                with self.assertRaisesRegex(ValueError, "storage"):
                    self.store.load(self.key)


class DocumentTests(TestCase):
    @classmethod
    def setUpClass(cls):
        cls.catalog = catalog()

    def errors(self, doc):
        return [item for item in validate(doc, self.catalog) if item["level"] == "error"]

    def test_starter_is_valid(self):
        self.assertEqual(validate(starter(), self.catalog), [])

    def test_invalid_project_fields(self):
        bad = [None, [], {**project(), 9: 4}, project(version=True),
               project(name="CON.txt"), project(name="AUX .txt"), project(id="COM1"),
               project(id="../mod"), project(name="unsafe\nname"), project(origin=[-1, 0]),
               project(origin=[1.0, 3]), project(size=[True, 1]), project(size=[1, 5]),
               project(spawn=[256, 0, 0]), project(spawn=[1, False, 0]), project(spawn=[1, 1, 8]),
               project(heat={"32,0": 42}), project(heat={"0,0": True}), project(heat={1: 7}),
               project(layers={"8_Floor": {}}), project(layers={"0_Floor": []}),
               project(layers={"0_Floor": {"2,03": "floor_0"}}), project(ground=[]),
               project(roads=[[0, 0, 1, False]]), project(parking=[[255, 0, 2, 3]]),
               project(rooms=[dict(name="kitchen", x=0, y=0, z=False, w=2, h=1)])]
        for doc in bad:
            with self.subTest(doc=doc), self.assertRaises(ValueError):
                check(doc)

    def test_invalid_sheet_names_and_slots(self):
        for tile in (None, "../foo_0", r"C:\tile_0", "file:stream_0", "nul_2",
                     "foo_01", "a\0b_1", "abc\ud800_0", "x/dir_0", "._0", "<x>_1"):
            with self.subTest(tile=tile), self.assertRaises(ValueError):
                check(project(layers={"0_Floor": {"5,6": tile}}))
        check(project(ground="books&misc_01_0"))

    def test_missing_and_transparent_tiles(self):
        doc = project(ground="unknown_0", layers={"3_Walls": {"1,2": "fencing_01_14",
                                                              "2,2": "fencing_01_14"}})
        issues = self.errors(doc)
        self.assertEqual(len(issues), 2)
        self.assertIn("unknown_0", issues[0]["message"])
        self.assertIn("fencing_01_14", issues[1]["message"])
        self.assertEqual(issues[1]["pos"], [1, 2, 3])

    def test_missing_tile_report_is_bounded(self):
        tiles = {f"{i},0": f"missing_{i}" for i in range(45)}
        issues = self.errors(project(layers={"0_Walls": tiles}))
        self.assertEqual(len(issues), 31)
        self.assertIn("15 more", issues[-1]["message"])

    def test_undefined_sheet_warning_is_per_sheet(self):
        tiles = {"9,0": "Smoke_01_0", "8,0": "Smoke_01_1"}
        issues = validate(project(layers={"0_Furniture": tiles}), self.catalog)
        self.assertEqual([i["level"] for i in issues if "Smoke_01" in i["message"]], ["warning"])

    def test_spawn_uses_effective_floor(self):
        water = "blends_natural_02_0"
        self.assertEqual(self.errors(project(ground=water))[0]["pos"], [5, 6, 0])
        land = {"5,6": "blends_natural_01_32"}
        self.assertFalse(self.errors(project(ground=water, layers={"0_Floor": land})))
        self.assertTrue(self.errors(project(spawn=[5, 6, 1], layers={"0_Floor": land})))
        self.assertFalse(self.errors(project(spawn=[5, 6, 1], layers={"1_Floor": land})))
        self.assertTrue(self.errors(project(layers={"0_Floor": {"5,6": "fixtures_doors_02_5"}})))

    def test_collision_is_local_to_the_spawn_square_and_level(self):
        for tile in ("advertising_01_0", "appliances_cooking_01_0", "e_redmaple_1_3"):
            with self.subTest(tile=tile):
                layers = {"0_Furniture": {"5,6": tile}}
                self.assertEqual(self.errors(project(layers=layers))[0]["pos"], [5, 6, 0])
                layers = {"1_Furniture": {"5,6": tile}, "0_Furniture": {"5,7": tile}}
                self.assertFalse(self.errors(project(layers=layers)))

    def test_room_must_fit_one_cell_for_compilation(self):
        room = dict(name="hall", x=255, y=0, z=0, w=2, h=1)
        doc = project(size=[2, 1], rooms=[room])
        self.assertEqual(self.errors(doc)[0]["pos"], [255, 0, 0])
        room["w"] = 1
        self.assertFalse(self.errors(doc))
