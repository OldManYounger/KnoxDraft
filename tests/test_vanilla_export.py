# SPDX-License-Identifier: MPL-2.0
"""Real, read-only native fixtures. All test outputs go to disposable project builds."""
from hashlib import sha256
from itertools import product
import json
import os
from pathlib import Path
from struct import unpack_from
from tempfile import TemporaryDirectory
from unittest import TestCase, skipUnless

import _paths  # noqa: F401
from cell_reader import read_cell
from editor_assets import catalog
from editor_model import ROOT
import vanilla
import vanilla_export as export


FLOOR = "floors_interior_tilesandwood_01_45"
WALL = "walls_exterior_house_01_16"
GRASS = "blends_natural_01_32"


def room_references(path, low):
    """Scan LOTP records linearly without using the exporter's chunk logic."""
    data = path.read_bytes()
    cursor, refs = 12+8192, {}
    for chunk in range(1024):
        offset, = unpack_from("<Q", data, 12+chunk*8)
        end = unpack_from("<Q", data, 20+chunk*8)[0] if chunk < 1023 else len(data)
        assert offset == cursor
        index = 0
        while cursor < end:
            count, value = unpack_from("<ii", data, cursor)
            cursor += 8
            if count == -1:
                index += value
            else:
                if value >= 0:
                    x = chunk//32*8 + (index//8)%8
                    y = chunk%32*8 + index%8
                    refs[x, y, low+index//64] = value
                cursor += (count-1)*4
                index += 1
    return refs


class VanillaExportTests(TestCase):
    def setUp(self):
        builds = ROOT/"build"
        builds.mkdir(exist_ok=True)
        tmp = TemporaryDirectory(dir=builds)
        self.addCleanup(tmp.cleanup)
        self.folder = Path(tmp.name)
        self.lots = self.folder/"lots"

    def write(self, doc):
        summary = export.write_lots(doc, self.folder, lambda _: None)
        report = json.loads((self.folder/"vanilla-report.json").read_bytes())
        self.assertTrue(report["sourceVerified"])
        self.assertEqual(summary, report["summary"])
        self.assertEqual(doc["vanilla"]["hashes"], vanilla.source_hashes(doc["origin"], doc["size"]))
        for cell in report["cells"]:
            self.assertTrue(cell["decoded"])
            for filename, info in cell["files"].items():
                self.assertEqual(info["source"], doc["vanilla"]["hashes"][filename])
                self.assertEqual(info["output"], sha256((self.lots/filename).read_bytes()).hexdigest())
        return report["cells"]

    def test_two_cells_after_json_roundtrip_match_all_six_native_files(self):
        doc = json.loads(json.dumps(vanilla.import_cells([35, 35], [2, 1])))
        self.assertEqual(len(self.write(doc)), 2)
        self.assertEqual(len(list(self.lots.iterdir())), 6)
        for file in self.lots.iterdir():
            self.assertEqual(file.read_bytes(), (vanilla.SOURCE/file.name).read_bytes())
        for x in (35, 36):
            self.assertEqual(read_cell(self.lots, x, 35), read_cell(vanilla.SOURCE, x, 35))

    def test_seam_stacks_heat_and_wall_collision_change_only_at_the_edits(self):
        doc = vanilla.import_cells([35, 35], [2, 1])
        for x in (255, 256):
            doc["layers"].setdefault("0_Floor", {})[f"{x},100"] = FLOOR
            doc["layers"].setdefault("0_Walls", {})[f"{x},100"] = WALL
        doc["heat"].update({"31,12": 71, "32,12": 107})
        reports = self.write(doc)
        for i, r in enumerate(reports):
            with self.subTest(cell=r["cell"]):
                x = 35+i
                a = (255 if i == 0 else 0)
                source, result = read_cell(vanilla.SOURCE, x, 35), read_cell(self.lots, x, 35)
                self.assertEqual(r["tileEdits"], 1)
                self.assertEqual(r["collisionEdits"], 1)
                self.assertEqual(source.flags[a, 100], 0)
                source.tiles[a, 100, 0][0] = FLOOR
                # Floor, FloorOverlay, Stack01 retain their relative order.
                source.tiles[a, 100, 0].insert(2, WALL)
                source.flags[a, 100] = 4
                source.heat[a//8, 12] = (71, 107)[i]
                self.assertEqual(result.palette[:len(source.palette)], source.palette)
                source.palette = result.palette
                self.assertEqual(source, result)

    def test_dense_highrise_preserves_square_ids_objects_and_source_stack_order(self):
        origin = [49, 6]
        doc = vanilla.import_cells(origin, [1, 1])
        before = read_cell(vanilla.SOURCE, *origin)
        refs = room_references(vanilla.SOURCE/"world_49_6.lotpack", before.min_z)
        self.assertTrue(refs)
        self.assertGreater(before.max_z, 7)
        self.assertTrue(any(r.objects for r in before.rooms))
        # Replace one slot in a stack that would be reordered by a layer sort.
        for pos, stack in before.tiles.items():
            x, y, z = pos
            suffixes = vanilla.stack_layers(stack, z)
            ranks = [vanilla.ORDER[s] for s in suffixes]
            if z > 0 and ranks != sorted(ranks) and "Floor" in suffixes and FLOOR not in stack:
                break
        else:
            self.fail("Expected an upper-level stack in nonstandard order")
        doc["layers"][f"{z}_Floor"][f"{x},{y}"] = FLOOR
        before.tiles[pos][suffixes.index("Floor")] = FLOOR
        # Also extend the level range to shift all physical LOTP record positions.
        doc["layers"]["-2_Floor"] = {"6,9": FLOOR}
        before.tiles[6, 9, -2] = [FLOOR]
        before.min_z = -2
        self.write(doc)
        after = read_cell(self.lots, *origin)
        self.assertEqual(room_references(self.lots/"world_49_6.lotpack", after.min_z), refs)
        self.assertEqual(after.palette[:len(before.palette)], before.palette)
        before.palette = after.palette
        self.assertEqual(after, before)

    def test_native_basement_erasure_upper_floor_and_new_room(self):
        doc = vanilla.import_cells([21, 36], [1, 1])
        before = read_cell(vanilla.SOURCE, 21, 36)
        x, y, z = next(pos for pos in before.tiles if pos[2] < 0)
        for layer, data in doc["layers"].items():
            if layer.startswith(f"{z}_"):
                data.pop(f"{x},{y}", None)
        doc["layers"]["8_Floor"] = {"9,14": FLOOR}
        doc["rooms"].append(dict(name="study", x=9, y=14, w=1, h=1, z=8))
        report = self.write(doc)[0]
        self.assertEqual(report["addedRooms"], 1)
        result = read_cell(self.lots, 21, 36)
        self.assertNotIn((x, y, z), result.tiles)
        self.assertEqual(result.tiles[9, 14, 8], [FLOOR])
        self.assertEqual(result.rooms[:-1], before.rooms)
        self.assertEqual(result.buildings[:-1], before.buildings)
        self.assertEqual(result.buildings[-1], [len(before.rooms)])
        self.assertEqual(result.flags, before.flags)

    def test_void_water_and_ground(self):
        doc = vanilla.import_cells([0, 18], [1, 1])
        src = read_cell(vanilla.SOURCE, 0, 18)
        self.assertEqual(src.flags[0, 100], 32)
        doc["voids"].pop("0,100")
        doc["layers"].setdefault("0_Floor", {})["0,100"] = GRASS
        x, y = next(p for p, flag in src.flags.items() if flag == 8)
        doc["layers"]["0_Floor"].pop(f"{x},{y}", None)
        doc["voids"][f"{x},{y}"] = 1
        self.write(doc)
        after = read_cell(self.lots, 0, 18)
        self.assertEqual(after.tiles[0, 100, 0], [GRASS])
        self.assertEqual(after.flags[0, 100], 0)
        self.assertNotIn((x, y, 0), after.tiles)
        self.assertEqual(after.flags[x, y], 32)

    def test_forged_unknown_tile_cannot_hide_in_project_stats(self):
        doc = vanilla.import_cells([35, 35], [1, 1])
        doc["vanilla"]["stats"]["missing"].append("unrecognized_mod_123")
        doc["layers"]["0_Floor"]["1,2"] = "unrecognized_mod_123"
        with self.assertRaisesRegex(ValueError, "Unknown tile"):
            export.write_lots(doc, self.folder, lambda _: None)
        self.assertFalse((self.folder/"vanilla-report.json").exists())

    def test_missing_legacy_room_without_identity_rejected(self):
        doc = vanilla.import_cells([35, 35], [1, 1])
        del doc["vanilla"]["roomVersion"]
        for room in doc["rooms"]:
            room.pop("source")
        doc["rooms"].pop()
        with self.assertRaisesRegex(ValueError, "native building"):
            export.write_lots(doc, self.folder, lambda _: None)
        self.assertFalse(self.lots.exists())

    def test_mismatched_source_or_outside_build_folder_rejected_before_write(self):
        doc = vanilla.import_cells([35, 35], [1, 1])
        doc["vanilla"]["hashes"]["35_35.lotheader"] = "0"*64
        with self.assertRaisesRegex(ValueError, "differs"):
            export.write_lots(doc, self.folder, lambda _: None)
        self.assertFalse(self.lots.exists())
        with TemporaryDirectory() as temp:
            with self.assertRaisesRegex(ValueError, "build directory"):
                export.write_lots(doc, Path(temp), lambda _: None)
            self.assertFalse((Path(temp)/"lots").exists())

    @skipUnless(os.environ.get("ZM_TEST_WORLDED") == "1", "Set ZM_TEST_WORLDED=1 for native flags")
    def test_ground_flags_against_worlded_catalog_and_mixed_stacks(self):
        from editor_export import _compile, _source
        art = catalog()
        tiles = sorted(f"{k}_{i}" for k, row in art.items() for i in row["tiles"])
        examples = (GRASS, "furniture_shelving_01_23", "trashcontainers_01_20", "fencing_01_5",
                    "blends_natural_02_0", WALL, "walls_exterior_house_01_17",
                    "walls_exterior_house_01_18", "fixtures_doors_02_5", "fixtures_bathroom_01_65",
                    "fixtures_bathroom_01_58", "fixtures_windows_01_8", "e_redmaple_1_3")
        stacks = [(GRASS, t) for t in tiles] + list(product(examples, repeat=3))
        self.assertLessEqual(len(stacks), 65536)
        layers = {key: {f"{n%256},{n//256}": stack[k] for n, stack in enumerate(stacks)
                        if k < len(stack)} for k, key in enumerate(("0_Floor", "0_Walls", "0_Furniture"))}
        doc = dict(version=1, name="Flags", id="ZM_Flags", size=[1, 1], origin=[43, 32],
                   ground=GRASS, layers=layers, heat={}, rooms=[], spawn=[255, 255, 0],
                   roads=[], parking=[])
        _compile(_source(doc, self.folder), 1)
        native = read_cell(self.lots, 43, 32)
        for i, stack in enumerate(stacks):
            changes = {k: (None, t) for k, t in enumerate(stack)}
            self.assertEqual(native.tiles[i%256, i//256, 0], list(stack))
            self.assertEqual(native.flags[i%256, i//256], export._flags(0, changes, stack, art), stack)
