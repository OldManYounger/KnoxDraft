# SPDX-License-Identifier: MPL-2.0
"""Storage review and cleanup exclusively on synthetic temporary files."""
import json
import os
from pathlib import Path
import tempfile
import time
import unittest
from unittest.mock import patch

import _paths
import storage
from storage import Storage


TILE = "walls_exterior_house_01_1"
PLAN = dict(name="Example", version=1, width=3, height=2, layers={"0_Walls":{"2,1":TILE}},
            rooms=[dict(x=1,y=1,z=0,w=1,h=1,name="livingroom")], voids={})
KEY = "a"*32


class StorageFixture(unittest.TestCase):
    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.root = Path(folder.name).resolve()
        (self.root/"projects").mkdir()
        self.store = Storage(self.root, {})

    def write(self, relative, data="sample"):
        path = self.root/relative
        path.parent.mkdir(parents=True,exist_ok=True)
        path.write_text(data, encoding="utf8")
        return path


class TestLibrary(StorageFixture):
    def test_prefab_groups_are_local_labels_in_room_order(self):
        room = PLAN["rooms"][0]
        plan = dict(PLAN, rooms=[room, dict(room,z=1), dict(room,x=2), dict(room,x=0)],
                    roomGroups=[1,1,2,0])
        self.store.save(dict(key="prefabs",value=[PLAN,plan],version=""))
        self.assertEqual(Storage(self.root,{}).prefabs()["prefabs"],[PLAN,plan])

    def test_invalid_prefab_groups_cannot_enter_the_library(self):
        for labels in (None,{},1,[],[1,1],[True],[-1],[2],[0.5],["v35_35_0"]):
            with self.subTest(labels=labels), self.assertRaisesRegex(ValueError,"building groups"):
                self.store.save(dict(key="prefabs",value=[dict(PLAN,roomGroups=labels)],version=""))
        self.assertEqual(self.store.prefabs()["prefabs"],[])

    def test_restart_isolated_folder_and_lazy_load(self):
        prefs = self.store.preferences()
        self.assertNotIn("prefabs",prefs)
        values = {"tags":{TILE:["Brickwork"]}, "favorites":[TILE], "recent":[TILE], "prefabs":[PLAN]}
        for key,value in values.items():
            self.store.save(dict(key=key,value=value,version=""))
        reopened = Storage(self.root,{})
        with patch.object(storage,"_plan",side_effect=AssertionError("Unexpected startup scan")):
            prefs = reopened.preferences()
        self.assertEqual(reopened.prefabs()["prefabs"],values.pop("prefabs"))
        for key,value in values.items():
            self.assertEqual(prefs[key],value)
            self.assertEqual(len(prefs["versions"][key]),64)
        self.assertEqual(Storage(self.root/"unrelated",{}).preferences()["tags"],{})

    def test_concurrent_windows_keep_newer_data(self):
        other = Storage(self.root,{})
        change = dict(key="favorites",value=[TILE],version="")
        self.store.save(change)
        with self.assertRaisesRegex(ValueError,"another window"):
            other.save(dict(change,value=[]))
        self.assertEqual(self.store.preferences()["favorites"],[TILE])
        self.store.save(dict(change,key="recent"))
        other.save(dict(change,key="recent",value=["fencing_01_2"]))
        self.assertEqual(self.store.preferences()["recent"],["fencing_01_2",TILE])

    def test_legacy_merge_once_per_origin(self):
        old = {"prefabs":[PLAN],"tags":{TILE:["Stone"]},"favorites":[TILE],"recent":[TILE]}
        self.assertTrue(self.store.save(dict(migrate=old,source="desktop"))["imported"])
        self.assertFalse(self.store.save(dict(migrate=old,source="desktop"))["imported"])
        again = dict(old,tags={TILE:["Brick","stone"]},recent=["fencing_01_0"],
                     prefabs=[dict(reversed(PLAN.items()))])
        self.store.save(dict(migrate=again,source="browser"))
        prefs = self.store.preferences()
        self.assertEqual(prefs["migrated"],["desktop","browser"])
        self.assertEqual(prefs["tags"],{TILE:["Stone","Brick"]})
        self.assertEqual(prefs["recent"],[TILE,"fencing_01_0"])
        self.assertEqual(self.store.prefabs()["prefabs"],[PLAN])

    def test_reject_incomplete_or_malformed_migration_before_writing(self):
        for old in ({"recent":[TILE],"tags":{"../other":["OK"]}},
                    {"tags":{TILE:["tag"]*17}}, {"prefabs":[dict(PLAN,width=1)]},
                    {"unexpected":[TILE]},{"prefabs":[dict(PLAN,layers={"0_Floor":{"2,1":"NUL_0"}})]}):
            with self.subTest(old=old), self.assertRaises(ValueError):
                self.store.save(dict(migrate=old,source="desktop"))
        self.assertEqual(self.store.preferences()["migrated"],[])
        self.assertFalse(list(self.store.library.glob("*.json")))

    def test_reject_arbitrary_paths_and_excessive_data(self):
        for key,value in (("../x",[]),("recent",[f"floor_{n}" for n in range(49)]),
                          ("migrated",["browser"]),("favorites",["nul_1"]),("tags",{TILE:["x"*41]})):
            with self.subTest(key=key),self.assertRaises(ValueError):
                self.store.save(dict(key=key,value=value,version=""))
        with patch.dict(storage.LIMITS,tags=8),self.assertRaisesRegex(ValueError,"too large"):
            self.store.save(dict(key="tags",value={TILE:["shop"]},version=""))
        self.assertFalse(list(self.store.library.glob("*.json")))

    def test_corrupt_library_is_not_overwritten(self):
        path = self.write("projects/preferences/tags.json","invalid")
        self.assertEqual(self.store.preferences()["unavailable"],["tags"])
        with self.assertRaises(ValueError):
            self.store.save(dict(key="tags",value={},version=""))
        self.assertEqual(path.read_text(encoding="utf8"),"invalid")

    def test_linked_data_is_neither_loaded_nor_overwritten(self):
        path = self.write("projects/unrelated.json",json.dumps([TILE]))
        self.store.library.mkdir()
        try:
            os.link(path,self.store.library/"favorites.json")
        except OSError:
            self.skipTest("Hard links are unavailable on this temporary volume.")
        self.assertIn("favorites",self.store.preferences()["unavailable"])
        with self.assertRaises(ValueError):
            self.store.save(dict(key="favorites",value=[],version=""))
        self.assertEqual(json.loads(path.read_text(encoding="utf8")),[TILE])


class TestStorageReview(StorageFixture):
    def export(self,key=KEY):
        folder = self.root/"build/editor"/key
        for file in ("local.zip","Workshop.zip","checks.json","project.zmap","world.log","local/mod/info"):
            self.write(folder/file)
        self.store.mark_export(key)
        self.assertTrue((folder/storage.MARKER).is_file())
        return folder

    def profile(self):
        folder = self.root/"test-environment"/"editor-test1234"
        for file in ("mods/default.txt","mods/example/mod.info","launcher.log","options.ini"):
            self.write(folder/file)
        self.store.mark_play(dict(path=str(folder),pid=4567))
        self.assertTrue((folder/storage.MARKER).is_file())
        return folder

    def aged(self):
        # Simulate a later scan without changing the files or signatures.
        future = time.time_ns() + 31*86400*10**9
        clock = patch.object(storage.time,"time_ns",return_value=future)
        clock.start()
        self.addCleanup(clock.stop)

    def retired(self):
        processes = patch.object(storage, "_running",return_value=False)
        processes.start()
        self.addCleanup(processes.stop)

    def clean(self,ticket):
        return self.store.action(dict(action="clean",ticket=ticket))

    def test_only_aged_retired_unchanged_generated_exports(self):
        folder = self.export()
        project = self.write("projects/test.zmap")
        other = self.write("build/editor/"+("b"*32)+"/project.zmap")
        modified = self.export("c"*32)
        self.write(modified/"private.txt")
        active = self.export("d"*32)
        self.store.jobs[active.name] = {}
        private_log = self.write(self.export("e"*32)/"world.log","Personal notes")
        self.retired()
        self.assertNotIn("ticket",self.store.report()["categories"]["exports"])
        self.aged()
        result = self.store.report()
        self.assertNotIn(str(self.root),json.dumps(result))
        self.assertEqual(result["categories"]["exports"]["items"],1)
        ticket = result["categories"]["exports"]["ticket"]
        self.clean(ticket)
        self.assertFalse(folder.exists())
        for path in (project,other,modified/"private.txt",active/"local.zip",private_log):
            self.assertTrue(path.is_file())
        with self.assertRaises(ValueError):
            self.clean(ticket)

    def test_live_process_and_saved_games_protected(self):
        self.export()
        folder = self.profile()
        self.aged()
        other = Storage(self.root,{})
        self.assertNotIn("ticket",other.report()["categories"]["exports"])
        with patch.object(storage,"_running",side_effect=lambda pid:pid==4567):
            self.assertNotIn("ticket",other.report()["categories"]["profiles"])
        self.retired()
        ticket = self.store.report()["categories"]["profiles"]["ticket"]
        save = self.write(folder/"Saves/Sandbox/playtest/map.bin")
        with self.assertRaisesRegex(ValueError,"Storage changed"):
            self.clean(ticket)
        self.assertNotIn("ticket",self.store.report()["categories"]["profiles"])
        self.assertTrue(save.is_file())
        self.assertTrue((folder/"mods/default.txt").is_file())

    def test_profile_cleanup_preserves_non_generated_files(self):
        folder = self.profile()
        self.retired()
        self.aged()
        personal = self.write(folder/"notes.txt")
        self.clean(self.store.report()["categories"]["profiles"]["ticket"])
        self.assertFalse((folder/"mods").exists())
        self.assertFalse((folder/"launcher.log").exists())
        self.assertTrue(personal.exists())
        self.assertTrue((folder/"options.ini").exists())

    def test_log_only_cleanup_keeps_export_eligible(self):
        folder = self.export()
        self.retired()
        self.aged()
        self.clean(self.store.report()["categories"]["logs"]["ticket"])
        self.assertFalse((folder/"world.log").exists())
        self.assertTrue((folder/"Workshop.zip").exists())
        self.assertIn("ticket",self.store.report()["categories"]["exports"])

    def test_only_old_content_addressed_previews(self):
        folder = Path("build/asset-cache-v1")
        preview = self.write(folder/("b"*64+".png"))
        unrelated = self.write(folder/"keep.png")
        index = self.write(folder/"index.json")
        self.assertNotIn("ticket",self.store.report()["categories"]["cache"])
        self.aged()
        self.clean(self.store.report()["categories"]["cache"]["ticket"])
        self.assertFalse(preview.exists())
        self.assertTrue(index.exists() and unrelated.exists())

    def test_restrict_cleanup_and_open_requests(self):
        protected = self.write("projects/keep.zmap")
        for request in (dict(action="open",path=str(protected)),
                        dict(action="clean",path=str(protected)),
                        dict(action="clean",ticket=str(protected))):
            with self.assertRaises(ValueError):
                self.store.action(request)
        with self.assertRaises(ValueError):
            storage._discard(self.root/"bad",{str(protected):storage._safe_stat(protected.lstat())})
        self.assertTrue(protected.exists())

    def test_reparse_points_and_links_rejected(self):
        from types import SimpleNamespace
        entry = SimpleNamespace(st_file_attributes=storage.stat.FILE_ATTRIBUTE_REPARSE_POINT,
                                st_mode=storage.stat.S_IFREG)
        with self.assertRaises(ValueError):
            storage._safe_stat(entry)


if __name__ == "__main__":
    unittest.main()
