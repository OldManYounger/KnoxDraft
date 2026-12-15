# SPDX-License-Identifier: MPL-2.0
"""Verify structural edits against the real read-only Build 42 source and runtime overlay."""
from copy import deepcopy
from io import BytesIO
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest import TestCase
import xml.etree.ElementTree as ET
from zipfile import ZIP_DEFLATED, ZipFile

import _paths  # noqa: F401
from cell_reader import Room, _Reader, _header, read_cell
from editor_assets import catalog
from editor_export import build
from editor_interchange import export_project, import_project
from editor_model import ROOT, check, validate
from room_plans import _describe, _objects, plans, runtime_plan, restore_room_sources, protected_rooms
from vanilla import SOURCE, import_cells, room_views, verify_source
from vanilla_export import _apply_rooms, _room_indices, write_lots

GROUP = "building-"+"a"*32


def room(x=120, y=130, z=0, name="office", group=GROUP):
    return dict(name=name, x=x, y=y, z=z, w=3, h=4, group=group)


def room_fixture(cx, cy):
    """Header-only fixture for dense and cross-border buildings."""
    native = _header(_Reader(SOURCE/f"{cx}_{cy}.lotheader"))
    rows = [r for i, item in enumerate(native.rooms)
            for r in room_views(item, cx, cy, i, (cx, cy))]
    return dict(origin=[cx, cy], size=[1, 1], vanilla=dict(roomVersion=1), rooms=rows)


class NativeRoomTests(TestCase):
    @classmethod
    def setUpClass(cls):
        cls.original = import_cells([35, 35], [1, 1])
        (ROOT/"build").mkdir(exist_ok=True)

    def setUp(self):
        # Copy only fields used by the room editor. No mutable source rooms are shared.
        self.doc = dict(self.original, rooms=deepcopy(self.original["rooms"]),
                        vanilla=deepcopy(self.original["vanilla"]))
        directory = TemporaryDirectory(dir=ROOT/"build")
        self.addCleanup(directory.cleanup)
        self.folder = Path(directory.name)

    def tearDown(self):
        verify_source(self.original)

    def test_import_assigns_stable_tokens_and_rectangle_order_is_irrelevant(self):
        d = self.doc
        self.assertEqual(d["vanilla"]["roomVersion"], 1)
        self.assertEqual([r["source"] for r in d["rooms"][:3]],
                         ["v35_35_0", "v35_35_0", "v35_35_1"])
        d["rooms"].reverse()
        plan = plans(d)[35, 35]
        self.assertEqual(plan.updates, [])
        self.assertEqual(plan.rooms, plan.source.rooms)
        self.assertEqual(plan.buildings, plan.source.buildings)

    def test_open_legacy_preserves_work_and_does_not_guess_at_unknown_rooms(self):
        d = self.doc
        del d["vanilla"]["roomVersion"]
        for r in d["rooms"]:
            r.pop("source")
        d["rooms"].reverse()
        d["rooms"].append(room())
        d["layers"] = dict(d["layers"], **{"1_Furniture": {"15,238": "furniture_seating_indoor_03_40"}})
        restored = restore_room_sources(d)
        self.assertNotIn("roomVersion", d["vanilla"])
        self.assertEqual(restored["rooms"][-2]["source"], "v35_35_0")
        self.assertEqual(restored["rooms"][-1], room())
        self.assertEqual(restored["layers"], d["layers"])
        self.assertEqual(plans(restored)[35, 35].added, 1)
        d["rooms"][0]["name"] = "unmatched"
        self.assertIs(restore_room_sources(d), d)
        d["vanilla"]["hashes"] = {}
        self.assertIs(restore_room_sources(d), d)

    def test_legacy_untagged_project_and_native_files_roundtrip_exactly(self):
        del self.doc["vanilla"]["roomVersion"]
        for r in self.doc["rooms"]:
            r.pop("source")
        write_lots(self.doc, self.folder, lambda _: None)
        self.assertEqual(runtime_plan(self.doc, self.folder), [])
        for f in (self.folder/"lots").iterdir():
            self.assertEqual(f.read_bytes(), (SOURCE/f.name).read_bytes())
        self.doc["rooms"][0]["name"] = "factory"
        with self.assertRaisesRegex(ValueError, "Legacy project"):
            plans(self.doc)

    def test_rename_resize_attach_and_add_group_in_a_populated_cell(self):
        d = self.doc
        for r in d["rooms"]:
            if r["source"] == "v35_35_0":
                r["name"] = "library"
            if r["source"] == "v35_35_6":
                r["w"] -= 1
        d["rooms"].extend([room(), room(z=1, name="storage"), room(16, 237, group="v35_35_0")])
        result = build(d, self.folder, lambda _: None)
        self.assertEqual(result["roomChanges"], dict(updated=2, added=1, removed=0))
        native = read_cell(self.folder/"lots", 35, 35)
        self.assertEqual(native.rooms[0].name, "library")
        self.assertEqual(len(native.rooms[0].rects), 2)
        self.assertEqual(native.rooms[6].rects, [(10, 221, 2, 4)])
        self.assertEqual(native.buildings[0][-1], 16)
        self.assertEqual(native.buildings[2], [14, 15])
        self.assertFalse(native.flags[12, 221] & 16)
        self.assertTrue(native.flags[120, 130] & 16)
        ids = _room_indices((self.folder/"lots/world_35_35.lotpack").read_bytes(), native.min_z)
        self.assertEqual(ids[120, 130, 0], 14)
        self.assertEqual(ids[16, 237, 0], 16)
        changes = runtime_plan(d, self.folder)
        self.assertEqual(changes[0]["before"][0]["name"], "livingroom")
        self.assertEqual(changes[0]["after"][0]["name"], "library")
        self.assertEqual(changes[2]["before"], [])
        self.assertEqual(changes[2]["after"][0]["rects"], [[9080, 9090, 3, 4]])
        dest = self.folder/"local"/d["id"]
        overlay = read_cell(dest/"common/media/maps"/result["map"], 35, 35)
        self.assertEqual((overlay.rooms, overlay.buildings), ([], []))
        self.assertEqual((overlay.tiles, overlay.flags), (native.tiles, native.flags))
        with ZipFile(self.folder/"native.zip") as z:
            for name in z.namelist():
                self.assertEqual(z.read(name), (self.folder/"lots"/Path(name).name).read_bytes())
        self.assertTrue(any((dest/"42/media/lua").rglob("*.lua")))

    def test_delete_entire_building_reindexes_surviving_rooms_and_flags(self):
        self.doc["rooms"] = [r for r in self.doc["rooms"] if r["source"] in {"v35_35_5", "v35_35_6"}]
        plan = plans(self.doc)[35, 35]
        self.assertEqual(plan.remap, {5: 0, 6: 1})
        # Exercise the native reader's optional nonnegative per-square room indexes.
        cell = read_cell(SOURCE, 35, 35)
        self.assertEqual(_apply_rooms(cell, plan, {(12, 237, 0): 0, (13, 221, 0): 5}), {(13, 221, 0): 0})
        write_lots(self.doc, self.folder, lambda _: None)
        native = read_cell(self.folder/"lots", 35, 35)
        self.assertEqual(native.buildings, [[0, 1]])
        self.assertEqual(native.rooms, plan.source.rooms[5:7])
        self.assertNotEqual(plan.source.rooms[5].name, "livingroom")
        self.assertFalse(native.flags[12, 237] & 16)
        self.assertTrue(native.flags[13, 221] & 16)
        changes = runtime_plan(self.doc, self.folder)
        self.assertEqual(len(changes), 1)
        self.assertEqual(len(changes[0]["before"]), 12)
        self.assertEqual(changes[0]["after"], [])

    def test_delete_last_room_keeps_explicit_empty_after(self):
        self.doc["rooms"] = []
        write_lots(self.doc, self.folder, lambda _: None)
        self.assertEqual([u["after"] for u in runtime_plan(self.doc, self.folder)], [[], []])
        self.assertEqual(read_cell(self.folder/"lots", 35, 35).rooms, [])

    def test_unknown_source_bad_group_and_overlap_rejected_before_compiling(self):
        for field, token in [("source", "../map"), ("source", "v35_35_-1"), ("source", "v035_35_0"),
                             ("group", "forged"), ("group", "building-"+"a"*31)]:
            with self.subTest(token=token):
                r = room()
                del r["group"]
                r[field] = token
                with self.assertRaisesRegex(ValueError, "Invalid"):
                    check(dict(self.doc, rooms=[r]))
        for extra, error in [([room(12, 237)], "overlaps"),
                             ([room(group="v35_35_999")], "unknown room"),
                             ([dict(self.doc["rooms"][0], source="v35_35_999")], "reference")]:
            d = dict(self.doc, rooms=self.doc["rooms"]+extra)
            issues = validate(d, catalog())
            self.assertTrue(any(i["level"] == "error" and error in i["message"] for i in issues), issues)
        self.doc["rooms"][0]["name"] = "hall"
        with self.assertRaisesRegex(ValueError, "share a name"):
            plans(self.doc)

    def test_editor_knows_which_native_rooms_are_locked(self):
        self.assertEqual(protected_rooms([35,35],[1,1]), [])
        self.assertIn("v34_35_1", protected_rooms([34,35],[2,1]))

    def test_rejects_cross_boundary_and_malformed_references(self):
        d = room_fixture(34, 35)
        target = next(r for r in d["rooms"] if r["source"] == "v34_35_1")
        target["name"] = "different"
        with self.assertRaisesRegex(ValueError, "spans a cell"):
            plans(d)
        d = dict(self.doc, size=[2, 1])
        with self.assertRaisesRegex(ValueError, "boundary"):
            plans(dict(d, rooms=[room(x=255)]))
        d["rooms"][0]["x"] += 256
        with self.assertRaisesRegex(ValueError, "another cell|share a name"):
            plans(d)
        d["rooms"] = [room(), room(x=405)]
        with self.assertRaisesRegex(ValueError, "cannot span"):
            plans(d)

    def test_markers_are_room_relative_for_lua_and_cell_relative_for_binary(self):
        d = room_fixture(49, 6)
        for r in d["rooms"]:
            if r["source"] == "v49_6_3":
                r["name"] = "auditorium"
        plan = plans(d)[49, 6]
        self.assertEqual(plan.source.rooms[3].objects, plan.rooms[3].objects)
        _, group = plan.updates[0]
        rows = _describe(plan, group, 49, 6)
        data = next(r for r in rows if r["name"] == "auditorium")
        self.assertEqual(data["objects"][0], [7, 2, 4])
        self.assertEqual(data["rects"][0], [12561, 1711, 5, 11])
        source = Room("office", 0, [(5, 6, 4, 4)], [(1, 5, 7), (3, 8, 9)])
        self.assertEqual(_objects(source, [(8, 9, 4, 4)]), [(1, 8, 10), (3, 11, 12)])
        self.assertEqual(_objects(source, [(5, 6, 2, 2)]), [(1, 5, 7)])

    def test_edited_tmx_roundtrip_preserves_building_identity(self):
        from atlas import zone_overlay
        key = next(r["id"] for r in zone_overlay([35,35],[1,1]) if r["type"] == "Basement" and r["removable"])
        self.doc["removedZones"] = [key]
        self.doc["rooms"].append(room())
        raw = export_project(self.doc)
        with ZipFile(BytesIO(raw)) as archive:
            files = {n: archive.read(n) for n in archive.namelist()}
        xml = ET.fromstring(files["cell_0_0.tmx"])
        for obj in xml.findall("objectgroup/object"):
            if obj.get("name") == "livingroom":
                obj.set("name", "library")
        files["cell_0_0.tmx"] = ET.tostring(xml)
        updated = BytesIO()
        with ZipFile(updated, "w", ZIP_DEFLATED) as z:
            for name, data in files.items():
                z.writestr(name, data)
        d, warnings = import_project("source.zip", updated.getvalue())
        self.assertIn("External TMX room changes", " ".join(warnings))
        self.assertEqual(d["removedZones"], [key])
        self.assertEqual([r["source"] for r in d["rooms"] if r["name"] == "library"], ["v35_35_0"]*2)
        self.assertTrue(any(r.get("group") == GROUP for r in d["rooms"]))
        self.assertEqual(len(plans(d)[35, 35].updates), 2)
