# SPDX-License-Identifier: MPL-2.0
"""Round-trip perpendicular wall openings through project, source and native formats."""
from io import BytesIO
import os
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest import TestCase, skipUnless
from zipfile import ZipFile

from _paths import ROOT
from cell_reader import read_cell
from editor_interchange import export_project, import_project
from editor_model import Store, check
from storage import Storage
import vanilla
from vanilla_export import write_lots


N_OPEN = "walls_interior_house_01_11"
W_OPEN = "walls_interior_house_01_26"
N_FRAME = "fixtures_doors_frames_01_7"
W_FRAME = "fixtures_doors_frames_01_6"
N_DOOR = "fixtures_doors_02_5"
W_DOOR = "fixtures_doors_02_4"
W_WALL = "walls_interior_house_01_16"

# A north doorway and a perpendicular wall, two doors, two windows, and
# only the second wall after an eraser removed the first edge.
CASES = (
    dict(Walls=N_OPEN, Walls2=W_WALL, Frames=N_FRAME, Doors=N_DOOR),
    dict(Walls=W_OPEN, Walls2=N_OPEN, Frames=W_FRAME, Frames2=N_FRAME, Doors=W_DOOR, Doors2=N_DOOR),
    dict(Walls="walls_interior_house_01_9", Walls2="walls_interior_house_01_24",
         Windows="fixtures_windows_01_57", Windows2="fixtures_windows_01_56"),
    dict(Walls2=W_WALL),
)


def paint(layers):
    # Deliberately reverse insertion order. Authored and imported maps must
    # still write the wall geometry before the fixtures on both edges.
    for i, stack in enumerate(CASES):
        for name, tile in reversed(stack.items()):
            layers.setdefault("0_" + name, {})[f"{i},0"] = tile


def fixture():
    layers = {}
    paint(layers)
    room = dict(x=0, y=0, w=4, h=3, z=0, name="kitchen")
    return dict(version=1, name="Corners", id="KD_Corners", size=[1, 1], origin=[43, 32],
                ground="blends_natural_01_32", spawn=[80, 80, 0], layers=layers,
                rooms=[room], heat={}, roads=[], parking=[])


class WallEdges(TestCase):
    def setUp(self):
        builds = ROOT / "build"
        builds.mkdir(exist_ok=True)
        tmp = TemporaryDirectory(dir=builds)
        self.addCleanup(tmp.cleanup)
        self.folder = Path(tmp.name)

    def test_saved_project_prefab_and_editable_sources(self):
        doc = fixture()
        store = Store(self.folder / "projects")
        store.save("a"*32, doc)
        self.assertEqual(store.load("a"*32), doc)
        prefab = dict(version=1, name="Corners", width=4, height=3, layers=doc["layers"],
                      rooms=doc["rooms"], voids={})
        Storage(self.folder, {}).save(dict(key="prefabs", value=[prefab], version=""))
        self.assertEqual(Storage(self.folder, {}).prefabs()["prefabs"], [prefab])

        package = export_project(doc)
        self.assertEqual(import_project("corners.zip", package), (doc, []))
        with ZipFile(BytesIO(package)) as archive:
            for name in ("cell_0_0.tmx", "buildings/room_001.tbx"):
                with self.subTest(file=name):
                    # Standalone files do not carry the project spawn point.
                    restored, _ = import_project(name, archive.read(name))
                    for layer, grid in doc["layers"].items():
                        self.assertEqual(restored["layers"][layer], grid)
        with self.assertRaisesRegex(ValueError, "Invalid layer"):
            check(dict(doc, layers={"0_Walls3": {"0,0": W_WALL}}))

    def assert_edges(self, cell):
        for i, stack in enumerate(CASES):
            with self.subTest(x=i):
                self.assertEqual(cell.tiles[i, 0, 0][1:], list(stack.values()))
                self.assertEqual(cell.flags[i, 0] & 6, 6 if i < 3 else 4)

    @skipUnless(os.environ.get("ZM_TEST_WORLDED") == "1", "Enable native WorldEd compiler")
    def test_worlded_writes_both_edges_and_collision_bits(self):
        from editor_export import _compile, _source, _verify_cell
        doc = fixture()
        _compile(_source(doc, self.folder), 1)
        _verify_cell(doc, self.folder, 0, 0)
        self.assert_edges(read_cell(self.folder / "lots", *doc["origin"]))

    def test_import_keeps_original_stack_slots_and_both_new_edges(self):
        doc = vanilla.import_cells([32, 46], [1, 1])
        # This vanilla doorway has intervening trim on Stack01 and Stack03.
        # Earlier saves refer to the doorway by Stack02, not Walls2.
        pos = "238,119"
        self.assertEqual(doc["layers"]["0_Stack02"][pos], "walls_interior_house_04_75")
        doc["layers"]["0_Walls"][pos] = W_WALL
        paint(doc["layers"])
        write_lots(doc, self.folder, lambda _: None)
        cell = read_cell(self.folder / "lots", *doc["origin"])
        self.assert_edges(cell)
        original = read_cell(vanilla.SOURCE, *doc["origin"])
        expected = original.tiles[238,119,0].copy()
        expected[1] = W_WALL
        self.assertEqual(cell.tiles[238,119,0], expected)
        self.assertEqual(cell.flags[238,119], original.flags[238,119])
        self.assertEqual(vanilla.source_hashes(doc["origin"], doc["size"]), doc["vanilla"]["hashes"])
