# SPDX-License-Identifier: MPL-2.0
"""Exercise authored data and the most recent local compiler output, without a GUI."""
import hashlib
import json
from pathlib import Path
import shutil
import subprocess
import tempfile
import unittest
from unittest.mock import patch

import _paths  # noqa: F401
from alder import ROOT, Scene
from build_cell import verify, worldmap
from cell_reader import read_cell
from reference import worlded
from worldmap_binary import write_binary


class CellTest(unittest.TestCase):
    def setUp(self):
        self.scene = Scene("b")
        candidates = list((ROOT/"build").glob("alder-b-*/checks.json"))
        self.assertTrue(candidates, "Run python backend/build_cell.py --variant b first")
        self.folder = max(candidates,key=lambda p:p.stat().st_mtime).parent
        self.key = f"{self.scene.cx}_{self.scene.cy}"

    def test_round_trip(self):
        self.assertEqual(verify(self.scene, self.folder/"lots")["roof"],56)
        actual = read_cell(self.folder/"lots",self.scene.cx,self.scene.cy)
        self.assertEqual(actual.tiles[123,123,0][0],self.scene.marker_tile)
        self.assertEqual(actual.flags[self.scene.door],2)
        self.assertTrue(actual.flags[self.scene.spawn]&16)

    def test_wrong_variant_rejected(self):
        with self.assertRaisesRegex(ValueError, "Expected"):
            verify(Scene("a"),self.folder/"lots")

    def test_same_files_for_local_and_workshop(self):
        info = json.loads((self.folder/"checks.json").read_text())
        self.assertEqual(info["probe"],self.scene.probe())
        for base in [self.folder/"local", self.folder/"Workshop/AlderRest/Contents/mods"]:
            mod = base/self.scene.spec["id"]
            self.assertEqual(info["sha256"],{p.relative_to(mod).as_posix():
                hashlib.sha256(p.read_bytes()).hexdigest() for p in mod.rglob("*") if p.is_file()})
            self.assertFalse(list(mod.rglob("ZMPlaytest*")))
        self.assertFalse(list((self.folder/"Workshop").rglob("probe.json")))

    def test_truncation_and_corrupt_offset(self):
        with tempfile.TemporaryDirectory(dir=ROOT/"build") as work:
            copy = Path(work)/"lots"
            shutil.copytree(self.folder/"lots",copy)
            for file in copy.iterdir():
                original = file.read_bytes()
                with self.subTest(file.name):
                    file.write_bytes(original[:-1])
                    with self.assertRaises(ValueError):
                        read_cell(copy,self.scene.cx,self.scene.cy)
                    file.write_bytes(original)
            target = copy/f"world_{self.key}.lotpack"
            target.write_bytes(target.read_bytes()[:12]+bytes(8)+target.read_bytes()[20:])
            with self.assertRaisesRegex(ValueError,"offset"):
                read_cell(copy,self.scene.cx,self.scene.cy)

    def test_stale_output(self):
        with patch("subprocess.run") as run:
            with self.assertRaisesRegex(ValueError,"populated"):
                worlded.compile_map(self.folder/"reference.pzw",10)
            run.assert_not_called()

    def test_timeout_and_incomplete_export(self):
        with tempfile.TemporaryDirectory(dir=ROOT/"build") as work:
            path = Path(work)/"reference.pzw"
            (path.parent/"lots").mkdir()
            with patch("subprocess.run",side_effect=subprocess.TimeoutExpired("WorldEd",1)):
                with self.assertRaises(subprocess.TimeoutExpired):
                    worlded.compile_map(path,1)
            with patch("subprocess.run",return_value=subprocess.CompletedProcess([],0)):
                with self.assertRaisesRegex(RuntimeError,"did not confirm"):
                    worlded.compile_map(path,1)
            self.assertFalse((path.parent/"local").exists())
            self.assertFalse((path.parent/"Workshop").exists())

    def test_geometry(self):
        with tempfile.TemporaryDirectory(dir=ROOT/"build") as work:
            xml = Path(work)/"worldmap.xml"
            binary = Path(work)/"worldmap.xml.bin"
            worldmap(self.scene,xml)
            write_binary(self.scene,binary)
            self.assertTrue(binary.read_bytes().startswith(b"IGMB\x02\x00\x00\x00\x00\x01\x00\x00"))
            data = self.folder/"local"/self.scene.spec["id"]/"common/media/maps"/self.scene.spec["map"]
            for p in [xml,binary]:
                self.assertEqual(p.read_bytes(),(data/p.name).read_bytes())
            self.scene.house = [252,252,8,7]
            with self.assertRaises(ValueError):
                write_binary(self.scene,binary)
