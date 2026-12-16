# SPDX-License-Identifier: MPL-2.0
"""Verify imported and authored basement UI, project persistence and optional package export."""
import argparse
import json
import os
from pathlib import Path
import subprocess
import sys
from tempfile import mkdtemp
from zipfile import ZipFile

from _paths import ROOT
from cell_reader import read_cell
from desktop import serving
import vanilla


def verify(folder):
    project = json.loads((folder / "project.zmap").read_bytes())
    assert project["origin"] == [35, 35] and project["size"] == [1, 1]
    assert project["gameplay"] == [dict(kind="basement", box=[125, 108, 7, 7], value="W", stairX=1, stairY=3)]
    cell = read_cell(folder / "lots", 35, 35)
    for i in range(3):
        assert f"fixtures_stairs_01_{42-i}" in cell.tiles[114, 109+i, -1]
        assert f"fixtures_stairs_01_{42-i}" in cell.tiles[109, 109+i, -2]
        assert not cell.tiles.get((114, 109+i, 0))
    assert {r.z for r in cell.rooms if r.name == "storage"} >= {-1, -2}
    summary = json.loads((folder / "checks.json").read_bytes())["summary"]
    assert summary["basements"] == {"registered": 2, "authored": 1}
    ident = project["id"]
    component = f"{ident}/common/media/maps/{summary['map']}/basements.lua"
    with ZipFile(folder / "local.zip") as local, ZipFile(folder / "Workshop.zip") as workshop:
        script = local.read(component)
        assert script == workshop.read(f"{ident}/Contents/mods/{component}")
        assert script.count(b"registerBasementSpawnLocation") == 2
        assert b"8970, 9193" in script and b"9085, 9068" in script
    print("PASS native stairs, openings, local and Workshop basement data", folder)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--tools-only", action="store_true", help="Skip export and package checks.")
    args = parser.parse_args()
    parent = ROOT / "build/basement-tests"
    parent.mkdir(parents=True, exist_ok=True)
    assert parent.resolve().is_relative_to(ROOT / "build")
    root = Path(mkdtemp(prefix="run-", dir=parent)).resolve()
    print("Basement test directory", root, flush=True)
    before = vanilla.source_hashes([35, 35], [1, 1])
    try:
        with serving(root, 0) as server:
            env = dict(os.environ, MAPPER_BASEMENTS_URL=server.url, MAPPER_BASEMENTS_DIR=str(root))
            command = ["node", "tests/basements_browser.cjs", *sys.argv[1:]]
            result = subprocess.run(command, cwd=ROOT, env=env, timeout=270)
            if result.returncode:
                return result.returncode
            jobs = list(server.app.jobs.values())
            assert not any("launched" in job for job in jobs)
            if args.tools_only:
                assert not jobs
            else:
                assert len(jobs) == 1 and jobs[0]["status"] == "done"
                folder = Path(jobs[0]["path"]).resolve()
                assert folder.parent == root / "build/editor"
                verify(folder)
    finally:
        assert before == vanilla.source_hashes([35, 35], [1, 1]), "Installed source changed"
    print("PASS installed source unchanged")
    return 0


if __name__ == "__main__":
    sys.exit(main())
