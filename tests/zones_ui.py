# SPDX-License-Identifier: MPL-2.0
"""Exercise map-click zone deletion, saved projects and exported vanilla room changes."""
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
from mapper import EditorServer
import vanilla


def verify(folder, hashes, reference):
    doc = json.loads((folder/"project.zmap").read_bytes())
    assert doc["origin"] == [35, 35] and doc["size"] == [1, 1]
    assert doc["vanilla"]["hashes"] == hashes
    assert doc.get("removedZones", []) == ([reference] if reference else [])
    original = vanilla.import_cells([35, 35], [1, 1])
    expected = [r for r in original["rooms"] if r["source"] != "v35_35_0"]
    assert len(expected) == len(original["rooms"])-2 and doc["rooms"] == expected
    for key in ("layers", "ground", "heat", "roads", "parking", "spawn"):
        assert doc[key] == original[key], f"Unexpected edits to {key}"

    # Independently read both cells. The first room has two rectangles. Its
    # building survives, and the other room IDs move down by one.
    source = read_cell(vanilla.SOURCE, 35, 35)
    native = read_cell(folder/"lots", 35, 35)
    assert native.rooms == source.rooms[1:]
    assert native.buildings == [[i-1 for i in b if i != 0] for b in source.buildings]
    assert native.tiles == source.tiles and native.heat == source.heat
    report = json.loads((folder/"vanilla-report.json").read_bytes())
    assert report["sourceVerified"] and len(report["cells"]) == 1
    cell = report["cells"][0]
    assert cell["removedRooms"] == 1 and cell["changedBuildings"] == 1
    assert cell["tileEdits"] == cell["heatEdits"] == 0
    with ZipFile(folder/"native.zip") as archive:
        for name, digest in cell["files"].items():
            assert digest["source"] == hashes[name]
            assert archive.read("lots/"+name) == (folder/"lots"/name).read_bytes()

    summary = json.loads((folder/"checks.json").read_bytes())["summary"]
    assert summary["roomChanges"] == {"added": 0, "removed": 0, "updated": 1}
    ident = doc["id"]
    component = f"{ident}/42/media/lua/shared/ZMRooms_{ident}.lua"
    with ZipFile(folder/"local.zip") as local, ZipFile(folder/"Workshop.zip") as workshop:
        script = local.read(component)
        assert script == workshop.read(f"{ident}/Contents/mods/{component}")
        assert script.count(b"{before=") == 1
        before, after = script.split(b",after=", 1)
        assert b'name="livingroom",z=0,rects={{8972,9197,4,4},{8972,9201,5,3}}' in before
        assert b'name="livingroom"' not in after and b'name="diningroom"' in after
        # The duplicate-ID workaround ships no second copy of vanilla rooms.
        header = f"{ident}/common/media/maps/{summary['map']}/35_35.lotheader"
        assert local.read(header) == workshop.read(f"{ident}/Contents/mods/{header}")
        overlay = read_cell(folder/"local"/Path(header).parent, 35, 35)
        assert overlay.rooms == overlay.buildings == []
        assert overlay.tiles == native.tiles
        if reference:
            from atlas import zone_overlay
            row = next(r for r in zone_overlay([35, 35], [1, 1]) if r["id"] == reference)
            assert row["removable"] and summary["companions"]["removedZones"] == 1
            assert summary["companions"]["removedReferenceOnly"] == int(row["referenceOnly"])
            zone_component = f"{ident}/42/media/lua/shared/ZMZones_{ident}.lua"
            if row["referenceOnly"]:
                assert zone_component not in local.namelist()
            else:
                zones = local.read(zone_component)
                assert zones == workshop.read(f"{ident}/Contents/mods/{zone_component}")
                assert f'["type"]="{row["type"]}"'.encode() in zones
    return {"build": str(folder), "removedRooms": cell["removedRooms"],
            "remainingRooms": len(native.rooms), "preservedTileStacks": len(native.tiles),
            "roomChanges": summary["roomChanges"], "roomComponent": component}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--tools-only", action="store_true", help="Skip map packaging.")
    args = parser.parse_args()
    parent = ROOT/"build/zone-tests"
    parent.mkdir(parents=True, exist_ok=True)
    assert parent.resolve().is_relative_to(ROOT/"build")
    root = Path(mkdtemp(prefix="run-", dir=parent)).resolve()
    print("Zone test directory", root, flush=True)
    def source_files():
        return {pos: vanilla.source_hashes(list(pos), [1, 1]) for pos in ((35, 35), (41, 39), (32, 46))}

    before = source_files()
    with EditorServer(0, root) as server:
        thread = threading.Thread(target=server.serve_forever, daemon=True)
        thread.start()
        try:
            env = dict(os.environ, MAPPER_ZONES_URL=server.url, MAPPER_ZONES_DIR=str(root))
            command = ["node", "tests/zones_browser.cjs", *sys.argv[1:]]
            result = subprocess.run(command, cwd=ROOT, env=env, timeout=270)
            if result.returncode:
                return result.returncode
            jobs = list(server.app.jobs.values())
            assert not any("launched" in j for j in jobs)
            checks = json.loads((root/"browser.json").read_bytes())
            if args.tools_only:
                assert not jobs
            else:
                assert len(jobs) == 1 and jobs[0]["status"] == "done"
                folder = Path(jobs[0]["path"]).resolve()
                assert folder.parent == root/"build/editor"
                checks.update(verify(folder, before[35, 35], checks["reference"]))
        finally:
            server.shutdown()
            thread.join()
            assert before == source_files(), "Installed source changed"
    checks["verifiedSourceFiles"] = len({name for hashes in before.values() for name in hashes})
    (root/"verification.json").write_text(json.dumps(checks, indent=2), encoding="utf-8")
    print("PASS zone checks", checks)
    return 0


if __name__ == "__main__":
    sys.exit(main())
