# SPDX-License-Identifier: MPL-2.0
"""Exercise split-building warnings and explicit blank-map building membership."""
import os
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest import TestCase, skipUnless
from unittest.mock import patch

import _paths  # noqa: F401
from cell_reader import Cell, Room, _Reader, _header, read_cell
from editor_assets import catalog
from editor_export import _apply_building_groups, build
from editor_interchange import export_project, import_project
from editor_model import ROOT, validate
from room_plans import building_warnings, plans
from vanilla import import_cells, verify_source
from vanilla_export import _header as encode_header


A = "building-"+"a"*32
B = "building-"+"b"*32


def room(x, y, z=0, name="kitchen", **fields):
    return dict(x=x, y=y, w=3, h=3, z=z, name=name, **fields)


def project(*rooms):
    return dict(version=1, name="Grouped Rooms", id="KD_GroupedRooms", origin=[18, 26],
                size=[1, 1], ground="blends_natural_01_32", rooms=list(rooms),
                layers={}, spawn=[1, 1, 0], parking=[], roads=[], heat={})


class BuildingWarnings(TestCase):
    def test_imported_six_room_building_one_report_and_single_fix(self):
        doc = import_cells([35, 35], [1, 1])
        self.assertEqual(building_warnings(doc), [])
        start = len(doc["rooms"])
        for i in range(6):
            doc["rooms"].append(room(120+i%3*3, 130+i//3*3, group=f"building-{i:032x}"))
        warnings = building_warnings(doc)
        self.assertEqual(len(warnings), 1)
        warning = warnings[0]
        self.assertEqual(warning["level"], "warning")
        self.assertEqual(warning["code"], "building-groups")
        self.assertEqual(warning["pos"], [120, 130, 0])
        self.assertEqual(warning["indices"], list(range(start, start+6)))
        self.assertIn("6 buildings", warning["message"])
        self.assertIn("9080, 9090", warning["message"])
        self.assertIn("Buildings → Group rooms", warning["message"])
        issues = validate(doc, catalog())
        self.assertIn(warning, issues)
        self.assertFalse([i for i in issues if i["level"] == "error"])
        for i in warning["indices"]:
            doc["rooms"][i]["group"] = A
        self.assertEqual(building_warnings(doc), [])
        plan = plans(doc)[35, 35]
        self.assertEqual(len(plan.updates), 1)
        self.assertEqual(len(plan.buildings[-1]), 6)
        verify_source(doc)

    @patch("room_plans.building_links", return_value=([], {}))
    def test_edge_stacked_and_basement_contacts_only(self, _links):
        doc = dict(project(room(13, 13), room(16, 15), room(18, 17, 1), room(17, 17, 3),
                           room(16, 10), room(10, 13, -1), room(14, 13, -1),
                           room(10, 13, name="Outside"), room(13, 10, name="EMPTYOUTSIDE"),
                           room(253, 13), room(256, 13), room(90, 60), room(90, 63)),
                   vanilla={"roomVersion": 1}, size=[2, 1])
        self.assertEqual([w["indices"] for w in building_warnings(doc)],
                         [[0, 1, 2, 6], [11, 12]])
        doc["vanilla"] = {"legacy": True}
        self.assertEqual(building_warnings(doc), [])

    def test_original_owners_and_protected_native_rooms(self):
        a, b, c = "v18_26_0", "v18_26_1", "v18_26_2"
        doc = dict(project(room(10, 10, source=a), room(13, 10, source=b),
                           room(19, 10, source=c), room(25, 10, source="v18_26_3"),
                           room(16, 10, group=a)),
                   vanilla={"roomVersion": 1})
        with patch("room_plans.building_links", return_value=([c], {a: "A", b: "A", c: "C"})):
            self.assertEqual(building_warnings(doc), [])
            del doc["rooms"][-1]["group"]
            self.assertEqual(building_warnings(doc)[0]["indices"], [4])
            doc["rooms"][-1]["x"] = 22
            self.assertEqual(building_warnings(doc), [])

    def test_blank_default_auto_grouping_and_cross_cell_guard(self):
        doc = project(room(10, 10), room(13, 10))
        self.assertEqual(building_warnings(doc), [])
        doc["rooms"][1]["group"] = A
        self.assertEqual(building_warnings(doc)[0]["indices"], [0, 1])
        doc["rooms"][0]["group"] = A
        self.assertEqual(building_warnings(doc), [])
        doc["size"] = [2, 1]
        doc["rooms"][1]["x"] += 256
        issues = validate(doc, {"blends_natural_01": dict(tiles=[32], props={})})
        self.assertTrue(any(i["level"] == "error" and "cannot span" in i["message"] for i in issues))


class BlankMapBuildings(TestCase):
    def setUp(self):
        (ROOT/"build").mkdir(exist_ok=True)
        tmp = TemporaryDirectory(dir=ROOT/"build")
        self.addCleanup(tmp.cleanup)
        self.folder = Path(tmp.name).resolve()
        self.doc = project(room(10, 10, group=A), room(13, 10, group=B),
                           room(13, 13, name="hall"), room(13, 13, 1, "hall"),
                           room(13, 10, 1, "bedroom"), room(2, 2, name="garage", group=A))

    def header(self):
        # WorldEd assigns compiler IDs independently of the order in the editor.
        rooms = [Room(r["name"], r["z"], [(r["x"], r["y"], r["w"], r["h"])], [])
                 for r in reversed(self.doc["rooms"])]
        rooms[2].objects = [(1, 13, 13)]
        cell = Cell(0, 1, [self.doc["ground"]], rooms, [[0], [1, 2, 3, 4, 5]],
                    {divmod(i, 32): i%256 for i in range(1024)}, {}, {})
        path = self.folder/"lots/18_26.lotheader"
        path.parent.mkdir()
        path.write_bytes(encode_header(cell))
        return path, cell

    def test_membership_only_preserve_room_ids_markers_heat_and_other_auto_groups(self):
        path, expected = self.header()
        _apply_building_groups(self.doc, self.folder, 0, 0)
        expected.buildings = [[0, 5], [1, 2, 3], [4]]
        self.assertEqual(_header(_Reader(path)), expected)
        self.assertEqual(list(path.parent.iterdir()), [path])

    def test_second_cell_uses_local_coordinates_and_retains_project_metadata(self):
        path, expected = self.header()
        path = path.rename(path.with_name("19_26.lotheader"))
        self.doc["size"] = [2, 1]
        for r in self.doc["rooms"]:
            r["x"] += 256
        self.doc["rooms"].append(room(13, 10, group="building-"+"c"*32))
        doc, _ = import_project("source.zip", export_project(self.doc))
        self.assertCountEqual(doc["rooms"], self.doc["rooms"])
        _apply_building_groups(doc, self.folder, 1, 0)
        expected.buildings = [[0, 5], [1, 2, 3], [4]]
        self.assertEqual(_header(_Reader(path)), expected)

    def test_no_overrides_leave_output_untouched_and_mismatches_fail_safely(self):
        path, _cell = self.header()
        original = path.read_bytes()
        for r in self.doc["rooms"]:
            r.pop("group", None)
        _apply_building_groups(self.doc, self.folder, 0, 0)
        self.assertEqual(path.read_bytes(), original)
        self.doc["rooms"][0].update(group=A, x=100)
        with self.assertRaisesRegex(ValueError, "match a grouped room"):
            _apply_building_groups(self.doc, self.folder, 0, 0)
        self.assertEqual(path.read_bytes(), original)

    @skipUnless(os.environ.get("ZM_TEST_WORLDED") == "1", "Requires native WorldEd compiler")
    def test_worlded_local_and_workshop_readback(self):
        summary = build(self.doc, self.folder, lambda _: None)
        mod = self.doc["id"]
        maps = Path("common/media/maps")/summary["map"]
        lots = self.folder/"lots"
        cell = read_cell(lots, 18, 26)
        groups = [[(cell.rooms[i].rects[0][:2], cell.rooms[i].z) for i in group]
                  for group in cell.buildings]
        self.assertCountEqual([sorted(group) for group in groups], [
            [((2, 2), 0), ((10, 10), 0)], [((13, 10), 0)],
            [((13, 10), 1), ((13, 13), 0), ((13, 13), 1)]])
        for dest in [self.folder/"local"/mod/maps, self.folder/"Workshop"/mod/"Contents/mods"/mod/maps]:
            self.assertEqual(read_cell(dest, 18, 26), cell)
