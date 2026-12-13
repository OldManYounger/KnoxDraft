# SPDX-License-Identifier: MPL-2.0
"""Exercise vanilla room edits through the UI without launching the game."""
import argparse
from collections import Counter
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
from mapper import EditorServer
import vanilla


def verify(folder):
    doc = json.loads((folder/"project.zmap").read_bytes())
    native = read_cell(folder/"lots", 35, 35)
    expected = Counter((r["name"], r["z"], r["x"], r["y"], r["w"], r["h"]) for r in doc["rooms"])
    actual = Counter((r.name, r.z, *rect) for r in native.rooms for rect in r.rects)
    assert expected == actual
    assert len(native.rooms) == 21 and len(native.buildings) == 3
    assert sorted(map(len, native.buildings)) == [4, 4, 13]
    primary = next(b for b in native.buildings if len(b) == 13)
    rooms = [native.rooms[i] for i in primary]
    assert any(r.name == "office" and r.z == 0 and (13, 237, 3, 4) in r.rects for r in rooms)
    assert any(r.name == "storage" and (16, 237, 2, 2) in r.rects for r in rooms)
    assert not any(r.name in ("shed", "garage") for r in native.rooms)
    for x in (108, 124):
        assert "roofs_03_55" in native.tiles[x, 108, 2]
        assert "fixtures_stairs_01_42" in native.tiles[x+1, 109, 0]
    with ZipFile(folder/"native.zip") as archive:
        for name in ("35_35.lotheader", "world_35_35.lotpack", "chunkdata_35_35.bin"):
            assert archive.read("lots/"+name) == (folder/"lots"/name).read_bytes()
    # The private Workshop copy must include exactly the same generated room
    # update as the local package. Neither package should need a second mod.
    ident = doc["id"]
    component = f"{ident}/42/media/lua/shared/ZMRooms_{ident}.lua"
    with ZipFile(folder/"local.zip") as local, ZipFile(folder/"Workshop.zip") as workshop:
        script = local.read(component)
        assert script == workshop.read(f"{ident}/Contents/mods/{component}")
        assert script.count(b"{before=") == 4
        assert b'name="office",z=0,rects={{8973,9197,3,4}' in script
        assert b'name="storage",z=0,rects={{8976,9197,2,2}' in script
        assert b"after={}}" in script
        assert script.count(b"before={}") == 2
        assert b"Events." in script
    changes = json.loads((folder/"checks.json").read_bytes())["summary"]["roomChanges"]
    assert changes == {"added": 2, "removed": 1, "updated": 1}, changes
    return {"build": str(folder), "roomChanges": changes, "nativeRooms": len(native.rooms),
            "nativeBuildings": len(native.buildings), "rectangles": sum(actual.values()),
            "identicalRoomComponent": component}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--tools-only", action="store_true", help="Skip packaging the map.")
    args = parser.parse_args()
    # The long Workshop destination exercises the Windows path handling too.
    parent = ROOT/"build/room-tests"
    parent.mkdir(parents=True, exist_ok=True)
    assert parent.resolve().is_relative_to(ROOT/"build")
    root = Path(mkdtemp(prefix="run-", dir=parent)).resolve()
    print("Room test directory", root, flush=True)
    before = vanilla.source_hashes([35, 35], [1, 1])
    with EditorServer(0, root) as server:
        thread = threading.Thread(target=server.serve_forever, daemon=True)
        thread.start()
        try:
            command = ["node", "tests/rooms_browser.cjs", *sys.argv[1:]]
            env = dict(os.environ, MAPPER_ROOMS_URL=server.url, MAPPER_ROOMS_DIR=str(root))
            result = subprocess.run(command, cwd=ROOT, env=env, timeout=270)
            if result.returncode:
                return result.returncode
            jobs = list(server.app.jobs.values())
            assert not any("launched" in j for j in jobs)
            if args.tools_only:
                assert not jobs
                return 0
            assert len(jobs) == 1 and jobs[0]["status"] == "done"
            folder = Path(jobs[0]["path"]).resolve()
            assert folder.parent == root/"build/editor"
            checks = verify(folder)
        finally:
            server.shutdown()
            thread.join()
            assert before == vanilla.source_hashes([35, 35], [1, 1]), "Installed source changed"
    checks["verifiedSourceFiles"] = len(before)
    (root/"verification.json").write_text(json.dumps(checks, indent=2), encoding="utf-8")
    print("PASS independent checks of native geometry, groups, packaging and original hashes", checks)
    return 0


if __name__ == "__main__":
    sys.exit(main())
