# SPDX-License-Identifier: MPL-2.0
"""Build the vehicle playtest fixture through the real map and zone controls."""
import json
import os
from pathlib import Path
import subprocess
import sys
from tempfile import mkdtemp
import threading
from uuid import uuid4
from zipfile import ZipFile

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))

from mapper import EditorServer
from vehicle_zones import DEFAULTS
from vehicles_game import fixture
import vanilla


def normalized(row):
    values = dict(row["vehicle"])
    values.setdefault("faceDirection", False)
    if "custom" in values:
        values["custom"] = {**DEFAULTS, **values["custom"]}
    return {**row, "vehicle": values}


def verify(folder, expected):
    actual = json.loads((folder/"project.zmap").read_bytes())
    vanilla.verify_source(actual)
    for key in ("id", "origin", "size", "spawn", "layers", "rooms", "heat", "parking", "roads", "editedZones"):
        assert actual[key] == expected[key], key
    assert not actual.get("removedZones")
    assert [normalized(r) for r in actual["gameplay"]] == [normalized(r) for r in expected["gameplay"]]
    summary = json.loads((folder/"checks.json").read_bytes())["summary"]
    assert summary["vehicleDistributions"] == 2
    assert summary["companions"]["editedZones"] == 2
    ident = actual["id"]
    with ZipFile(folder/"local.zip") as local, ZipFile(folder/"Workshop.zip") as workshop:
        names = local.namelist()
        for name in names:
            if not name.endswith("/"):
                assert local.read(name) == workshop.read(f"{ident}/Contents/mods/{name}"), name
        models = b"".join(local.read(n) for n in names if "/ZMVehicles_" in n)
        assert b'["Base.Van"]' in models and b'["Base.CarLightsPolice"]' in models
        assert b"spawnRate = 100" in models and b"chanceToSpawnKey = 95" in models
        regions = b"".join(local.read(n) for n in names if n.endswith("/regions.lua"))
        assert regions.count(b'ParkingStall') == 3 and b'name = "fire"' in regions
        assert regions.count(b"FaceDirection = true") == 2
    return dict(stage=str(folder), vehicleDistributions=2, editedZones=2, matchingModFiles=len(names))


def main():
    parent = ROOT/"build/vehicle-tests"
    parent.mkdir(parents=True, exist_ok=True)
    assert parent.resolve().is_relative_to(ROOT/"build")
    root = Path(mkdtemp(prefix="run-", dir=parent)).resolve()
    print("Vehicle UI test directory", root, flush=True)
    before = vanilla.source_hashes([32, 46], [1, 1])
    expected = fixture()
    # Keep the same paved surface as the game probe. All assertions below use
    # zones authored through the editor after loading this untouched zone list.
    doc = {k:v for k,v in expected.items() if k not in {"gameplay", "editedZones"}}
    with EditorServer(0, root) as server:
        key = uuid4().hex
        server.app.store.save(key, doc)
        thread = threading.Thread(target=server.serve_forever, daemon=True)
        thread.start()
        try:
            env = dict(os.environ, MAPPER_VEHICLE_URL=server.url, MAPPER_VEHICLE_DIR=str(root),
                       MAPPER_VEHICLE_KEY=key)
            result = subprocess.run(["node", "tests/vehicles_browser.cjs"], cwd=ROOT, env=env, timeout=270)
            if result.returncode:
                return result.returncode
            job, = server.app.jobs.values()
            assert job["status"] == "done" and "launched" not in job
            folder = Path(job["path"]).resolve(strict=True)
            assert folder.parent == root/"build/editor"
            checks = json.loads((root/"browser.json").read_bytes())
            checks.update(verify(folder, expected))
        finally:
            server.shutdown()
            thread.join()
            assert before == vanilla.source_hashes([32, 46], [1, 1]), "Installed source changed"
    checks["verifiedSourceFiles"] = len(before)
    (root/"verification.json").write_text(json.dumps(checks, indent=2), encoding="utf-8")
    print("PASS vehicle editor", checks)
    return 0


if __name__ == "__main__":
    sys.exit(main())
