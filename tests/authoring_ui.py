# SPDX-License-Identifier: MPL-2.0
"""Run headless authoring and native export checks in a fresh local workspace."""
import argparse
import json
import os
from pathlib import Path
import subprocess
import sys
from tempfile import mkdtemp
import threading
from zipfile import ZipFile

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))

from cell_reader import read_cell
from editor_assets import catalog
from mapper import EditorServer


def verify(root, folder):
    """Read the compiled map independently of browser assertions and exporter logs."""
    assert folder.resolve().parent == root / "build/editor"
    assert folder.joinpath("checks.json").is_file()
    project = json.loads((folder/"project.zmap").read_bytes())
    assert project == json.loads((root/"authored.zmap").read_bytes())
    assert project["id"] == "ZM_ElmCourt"
    for name in ("local.zip", "Workshop.zip"):
        assert (root/name).read_bytes() == (folder/name).read_bytes()
        with ZipFile(root/name) as archive:
            assert archive.testzip() is None
    cell = read_cell(folder/"lots", 43, 32)
    assert (cell.min_z, cell.max_z) == (-1, 2)
    # WorldEd groups basement rooms separately from above-ground rooms.
    assert len(cell.rooms) == 12 and len(cell.buildings) == 4, (len(cell.rooms), len(cell.buildings))
    levels = [sorted(cell.rooms[i].z for i in group) for group in cell.buildings]
    assert sorted(levels) == [[-1, -1], [-1, -1], [0, 0, 1, 1], [0, 0, 1, 1]], levels
    for x in (124, 140):
        assert "fixtures_windows_01_57" in cell.tiles[x+2, 125, 0]
        assert "fixtures_doors_02_5" in cell.tiles[x+3, 132, 0]
        assert "fixtures_doors_frames_01_7" in cell.tiles[x+3, 132, 0]
        assert "furniture_seating_indoor_03_41" in cell.tiles[x+2, 130, 0]
        assert "roofs_03_55" in cell.tiles[x, 125, 2]
        assert "ceilings_01_0" in cell.tiles[x, 125, 2]
        for y, stair in ((126, 42), (127, 41), (128, 40)):
            sprite = f"fixtures_stairs_01_{stair}"
            assert sprite in cell.tiles[x+6, y, -1]
            assert sprite in cell.tiles[x+1, y, 0]
            assert (x+6, y, 0) not in cell.tiles
            assert (x+1, y, 1) not in cell.tiles
    assert "fencing_01_4" in cell.tiles[133, 129, 0]
    art = catalog()
    assert "HoppableW" in art["fencing_01"]["props"]["4"]
    assert "chairS" in art["furniture_seating_indoor_03"]["props"]["41"]
    report = dict(folder=str(folder), rooms=len(cell.rooms), buildings=len(cell.buildings),
                  levels=[cell.min_z, cell.max_z], squares=len(cell.tiles), verified=True)
    (root/"verification.json").write_text(json.dumps(report, indent=2), encoding="utf-8")
    print("PASS independently decoded rooms, stairways, holes, doors, windows, roof and transformed sprites", report)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--tools-only", action="store_true", help="Skip the WorldEd compilation and ZIP checks")
    args = parser.parse_args()
    parent = ROOT/"build/authoring-tests"
    parent.mkdir(parents=True, exist_ok=True)
    assert parent.resolve().is_relative_to(ROOT/"build")
    root = Path(mkdtemp(dir=parent, prefix="run-")).resolve()
    print("Authoring test directory", root, flush=True)
    with EditorServer(0, root) as server:
        thread = threading.Thread(target=server.serve_forever, daemon=True)
        thread.start()
        try:
            command = ["node", "tests/authoring_browser.cjs", *sys.argv[1:]]
            env = dict(os.environ, MAPPER_AUTHOR_URL=server.url, MAPPER_AUTHOR_DIR=str(root))
            result = subprocess.run(command, cwd=ROOT, env=env, timeout=240)
            if result.returncode:
                return result.returncode
            jobs = list(server.app.jobs.values())
            assert not any("launched" in j for j in jobs)
            if args.tools_only:
                assert not jobs
            else:
                assert len(jobs) == 1 and jobs[0]["status"] == "done"
                verify(root, Path(jobs[0]["path"]))
        finally:
            server.shutdown()
            thread.join()
    return 0


if __name__ == "__main__":
    sys.exit(main())
