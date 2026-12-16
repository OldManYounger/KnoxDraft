# SPDX-License-Identifier: MPL-2.0
"""Boundary checks for shared documents, Workshop metadata and local artwork."""
from io import BytesIO
from pathlib import Path
import stat
from struct import pack
from tempfile import TemporaryDirectory
from unittest import TestCase
from unittest.mock import patch
from zipfile import ZipFile, ZipInfo

from PIL import Image

import _paths  # noqa: F401
import atlas
import editor_assets as assets
import editor_interchange as exchange
from editor_model import check, starter
from map_features import validate_features
import vehicle_zones
if __package__:
    from .workshop_fixture import temporary_workshop
else:
    from workshop_fixture import temporary_workshop


class DocumentSafetyTest(TestCase):
    def test_native_metadata_types_coordinates_and_hashes(self):
        doc = starter()
        meta = dict(origin=doc["origin"], size=doc["size"], stats={}, order={}, patterns=[], hashes={})
        check(dict(doc, vanilla=meta))  # Older documents have no preview statistics.
        origin = "_".join(map(str, doc["origin"]))
        check(dict(doc, vanilla=dict(meta, hashes={origin+".lotheader":"a"*64},
                                    patterns=[["Walls","Floor"]], order={"0:2,3":0})))
        for changes in (
            dict(stats={"missing":{"length":"unexpected"}}),
            dict(stats={"missing":["not/a/sprite_1"]}),
            dict(stats={"occupied":["25,30"]}), dict(stats={"positions":True}),
            dict(stats={"safeSpawn":"yes"}), dict(stats={"rooms":-1}),
            dict(stats={"tiles":"<b>untrusted</b>"}), dict(stats={"maxZ":32}),
            dict(hashes={"unknown_lotheader":"a"*64}), dict(hashes={origin+".lotheader":"0"}),
            dict(patterns=[["Walls","Walls"]]), dict(patterns=[["Unknown"]]),
            dict(patterns=[["Walls"]], order={"0:0,0":True}),
            dict(patterns=[["Walls"]], order={"0:1024,0":0}),
            dict(order={"0:0,0":0}), dict(roomVersion=True), dict(extra=0),
        ):
            with self.subTest(changes=changes), self.assertRaises(ValueError):
                check(dict(doc, vanilla={**meta, **changes}))
        with self.assertRaises(ValueError):
            check(dict(doc, voids=[]))

    def test_archive_checks_all_members_before_opening_project(self):
        link = ZipInfo("outside.txt")
        link.external_attr = (stat.S_IFLNK | 0o777) << 16
        for extra in ((link,), ("readme.txt", "Readme.txt"), ("a/./notes",),
                      ("a//notes",), ("D:/unrelated.txt",)):
            data = BytesIO()
            with ZipFile(data,"w") as archive:
                archive.writestr("map.tmx",b"<map/>")
                for entry in extra:
                    archive.writestr(entry,b"unused")
            with self.subTest(extra=extra), self.assertRaisesRegex(ValueError,"Unsafe"):
                exchange._source("map.zip",data.getvalue())


class ProviderSafetyTest(TestCase):
    def setUp(self):
        self.root = self.enterContext(temporary_workshop())
        self.tiles = self.root/"2/mods/ZMTestTiles/42"
        self.manifest = self.tiles/"mod.info"
        self.definition = self.tiles/"media/test.tiles"
        self.dest = Path(self.enterContext(TemporaryDirectory()))

    def issues(self):
        issues = []
        validate_features(dict(dependencies=["ZMTestTiles"]), {},
                          lambda level, message: issues.append((level, message)))
        return issues

    def test_distinct_items_may_not_supply_the_same_mod(self):
        other = self.root/"3/mods/Other/42"
        other.mkdir(parents=True)
        (other/"mod.info").write_text("id=ZMTestTiles\n")
        data, sources = atlas.inventory()
        self.assertEqual(data["duplicates"], {"ZMTestTiles":["2","3"]})
        self.assertNotIn("ZMTestTiles",sources)
        self.assertNotIn("ZMTestTiles",data["mods"])
        self.assertTrue(any(level=="error" and "2, 3" in msg for level,msg in self.issues()))
        with self.assertRaisesRegex(ValueError,"Ambiguous"):
            atlas.copy_definitions(["ZMTestTiles"], self.dest)
        self.assertFalse(list(self.dest.iterdir()))

    def test_versions_share_identity_and_b42_requires_are_normalized(self):
        self.manifest.write_text("id=ZMTestTiles\n")
        new = self.tiles.parent/"42.3"
        new.mkdir()
        (new/"mod.info").write_text("id=ZMTestTiles\nrequire=\\ZMTestOverlap\n")
        self.assertEqual(atlas.inventory()[0]["mods"]["ZMTestTiles"]["requires"],["ZMTestOverlap"])
        self.assertIn(("warning","Workshop item 2 supplies ZMTestTiles."),self.issues())
        self.assertTrue(any(level=="error" and "ZMTestOverlap" in msg for level,msg in self.issues()))

    def test_oversized_manifest_is_isolated(self):
        self.manifest.write_bytes(b"x"*(atlas.MAX_MANIFEST+1))
        data, sources = atlas.inventory()
        self.assertEqual(data["skipped"],1)
        self.assertEqual(list(sources),["ZMTestOverlap"])

    def test_definitions_are_bounded_and_cannot_overwrite_stock_files(self):
        atlas.copy_definitions(["ZMTestTiles"],self.dest)
        self.assertEqual((self.dest/"test.tiles").read_bytes(),self.definition.read_bytes())
        with self.assertRaisesRegex(ValueError,"Duplicate"):
            atlas.copy_definitions(["ZMTestTiles"],self.dest)
        with patch.object(atlas,"MAX_DEFINITION",8), self.assertRaisesRegex(ValueError,"Oversized"):
            list(atlas.definitions("ZMTestTiles"))
        self.manifest.write_text("id=ZMTestTiles\ntiledef=../test 511\n")
        atlas.inventory.cache_clear()
        with self.assertRaisesRegex(ValueError,"Invalid Workshop"):
            list(atlas.definitions("ZMTestTiles"))

    def test_malformed_tile_definitions_rejected_before_use(self):
        head = pack("<4sII", b"tdef", 1,1)
        sprite = head+b"test_sheet_1\ntest_sheet_1.png\n"
        for data in (
            self.definition.read_bytes()+b"unexpected",
            pack("<4sII", b"tdef", 1, 65536),
            head+b"x"*5000+b"\n",
            head+b"sheet\n../outside.png\n"+pack("<5I",1,1,0,1,0),
            sprite+pack("<5I",2**32-1,1,0,1,0),
            sprite+pack("<4I",8,1,0,2**32-1),
            sprite+pack("<5I",8,1,0,1,300),
        ):
            self.definition.write_bytes(data)
            with self.assertRaises(ValueError), TemporaryDirectory() as folder:
                atlas.copy_definitions(["ZMTestTiles"],Path(folder))

    def test_unreadable_images_and_metadata_do_not_break_stock_catalog(self):
        custom = self.dest/"Custom.pack"
        custom.mkdir()
        with patch.multiple(assets,SHEETS=self.dest,CACHE=self.dest/"cache",ROOT=self.dest):
            assets._load.cache_clear()
            self.addCleanup(assets._load.cache_clear)
            stock = self.dest/"Tiles2x.pack"
            stock.mkdir()
            image = Image.new("RGBA",(1024,256),"green")
            image.save(stock/"base.png")
            image.save(custom/"orphan.png")
            image.save(custom/"invalid.png")
            (custom/"invalid.modid").write_bytes(b"A"*1024)
            (custom/"broken.modid").write_text("ZMTestTiles")
            (custom/"broken.png").write_bytes(b"invalid")
            self.assertEqual(list(assets.catalog()),["base"])
            with self.assertRaisesRegex(ValueError,"PNG"):
                assets.add_custom("test_sheet_1","ZMTestTiles",b"bad format")
            with patch.object(assets,"MAX_UPLOAD",1), self.assertRaisesRegex(ValueError,"16 MiB"):
                assets.add_custom("test_sheet_1","ZMTestTiles",b"large")

    def test_redirected_workshop_files_are_excluded(self):
        original = self.definition.lstat()
        redirected = type("Info",(),{"st_file_attributes":stat.FILE_ATTRIBUTE_REPARSE_POINT,
                                    "st_mode":original.st_mode})()
        with patch.object(Path,"lstat",return_value=redirected):
            self.assertFalse(atlas._plain(self.definition))
        scripts = self.tiles/"media/scripts"
        scripts.mkdir()
        (scripts/"fleet.txt").write_text("module Fleet {\nvehicle Example {}\n}")
        real = atlas._plain
        with patch.object(atlas,"_plain",side_effect=lambda p,**kw:p!=scripts and real(p,**kw)):
            vehicle_zones._provider.cache_clear()
            self.addCleanup(vehicle_zones._provider.cache_clear)
            self.assertEqual(vehicle_zones._provider("ZMTestTiles"),set())
