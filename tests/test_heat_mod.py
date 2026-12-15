# SPDX-License-Identifier: MPL-2.0
"""Verify native population coverage separately from the playable terrain."""
from itertools import product
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest import TestCase
from unittest.mock import patch

import _paths  # noqa: F401
from cell_reader import Cell, _Reader, _header, _lots
import heat_mod
from vanilla_export import _header as encode


class HeatModTest(TestCase):
    def test_coverage_includes_every_cell_of_indirect_diagonals(self):
        # A pair of diagonal Rosewood headers covers a 300-wide area.
        self.assertEqual(heat_mod.coverage({(27,39)}), set(product((31,32), (45,46))))
        self.assertEqual(heat_mod.coverage({(5,5)}), set(product(range(5,8), repeat=2)))
        # Some adjoining rectangles create other diagonals across the seam.
        for u, v in product(range(12), repeat=2):
            requested = {(u,v), (u+2,v), (u,v+1)}
            cells = heat_mod.coverage(requested)
            for a, b in product(range(max(0,u-2), u+5), range(max(0,v-2), v+4)):
                i, j = a*300//256, b*300//256
                if (a,b) in requested or {(i,j), (i+1,j+1)} <= cells:
                    expected = set(product(range(i,(a*300+299)//256+1), range(j,(b*300+299)//256+1)))
                    self.assertTrue(expected <= cells, (u, v, a, b, expected-cells))

    def setUp(self):
        temp = TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.root = Path(temp.name)
        self.source = self.root/"source"
        self.lots = self.root/"lots"
        self.data = self.root/"maps"/"Rose Test, KY"
        self.version = self.root/"42"
        for directory in (self.source, self.lots, self.data):
            directory.mkdir(parents=True)
        context = patch.object(heat_mod, "SOURCE", self.source)
        context.start()
        self.addCleanup(context.stop)
        self.doc = dict(origin=[32,46], size=[1,1], id="Rose_Test", vanilla={})
        self.title = self.data.name
        self.original = self.header({(20,12):2, (21,13):9})
        (self.source/"32_46.lotheader").write_bytes(self.original)
        (self.source/"31_45.lotheader").write_bytes(self.header({(25,29):137}))

    @staticmethod
    def header(changes):
        values = {divmod(i,32): 0 for i in range(1024)}
        values.update(changes)
        return encode(Cell(0,0,["tile_1"],[],[],values,{},{}))

    def install(self, header):
        (self.lots/"32_46.lotheader").write_bytes(header)
        result = {}
        heat_mod.install(self.doc, self.root, self.version, self.data, self.title, result)
        self.assertEqual((self.lots/"32_46.lotheader").read_bytes(), header)
        self.assertEqual((self.source/"32_46.lotheader").read_bytes(), self.original)
        return result

    def test_unchanged_positive_heat_has_no_runtime_component(self):
        self.assertEqual(self.install(self.original), {})
        self.assertFalse(self.version.exists())
        self.assertEqual(list(self.data.parent.iterdir()), [self.data])

    def test_clearing_and_full_byte_range_preserve_other_heat_and_no_geometry(self):
        current = self.header({(21,13):9, (23,20):255})
        result = self.install(current)
        self.assertEqual(result["heatChanges"], {"chunks":2, "peak":255})
        self.assertEqual(result["mapOrder"], [self.title, "Rose_Test_HeatSlot", "Muldraugh, KY", "Rose_Test_HeatData"])
        slot, aux = (self.data.parent / ("Rose_Test_Heat"+suffix) for suffix in ("Slot","Data"))
        self.assertEqual([p.name for p in slot.iterdir()], ["map.info"])
        self.assertEqual(len(list(aux.glob("*.lotheader"))), 4)
        for path in aux.glob("*.lotheader"):
            cell = _header(_Reader(path))
            _lots(_Reader(aux/("world_"+path.stem+".lotpack")), cell)
            self.assertFalse(cell.buildings or cell.rooms or cell.palette or cell.tiles)
            reference = (self.lots if path.stem=="32_46" else self.source)/path.name
            self.assertEqual(bytes(cell.heat.values()), reference.read_bytes()[-1024:] if reference.exists() else bytes(1024))
        script = (self.version/"media/lua/shared/ZMHeat_Rose_Test.lua").read_text()
        self.assertIn("{32,46,{{20,12,0},{23,20,255}}}", script)
        self.assertNotIn("SandboxVars", script)
        self.assertNotIn("addZombies", script)

    def test_clear_only(self):
        self.assertEqual(self.install(self.header({(21,13):9}))["heatChanges"], dict(chunks=1,peak=0))

    def test_new_authored_map_uses_empty_baseline(self):
        del self.doc["vanilla"]
        self.assertEqual(self.install(self.header({(20,12):128}))["heatChanges"], dict(chunks=1,peak=128))
