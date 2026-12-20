# SPDX-License-Identifier: MPL-2.0
"""Opt-in regression against a private Irvington .zmap. Keep both projects isolated."""
import json
from pathlib import Path
import subprocess
import sys
from tempfile import mkdtemp
from unittest.mock import patch
from zipfile import ZipFile

from _paths import ROOT
from cell_reader import read_cell
from desktop import serving
from editor_model import Store, check
import vanilla


def main(source):
    parent = ROOT / "build/irvington-tests"
    parent.mkdir(exist_ok=True, parents=True)
    assert parent.resolve() == parent
    root = Path(mkdtemp(dir=parent, prefix="run-")).resolve()
    print(root, flush=True)
    raw = source.read_bytes()
    doc = check(json.loads(raw))
    assert doc["origin"] == [10, 54] and doc["size"] == [1, 1]
    assert len({r["group"] for r in doc["rooms"] if not r.get("source")}) == 6
    doc.update(name="Irvington Roof Check", id="KD_IrvingtonRoofCheck")
    before = vanilla.source_hashes(doc["origin"], doc["size"])
    store = Store(root / "projects")
    store.save("a"*32, doc)
    store.remember("a"*32, dict(x=160, y=74, iso=True, floor=0, scale=54))
    with serving(root, 0) as server, patch.object(server.app, "launch", side_effect=AssertionError) as launch:
        result = subprocess.run(["node", "tests/irvington_browser.cjs", server.url, str(root)], cwd=ROOT, timeout=200)
        launch.assert_not_called()
    assert source.read_bytes() == raw and vanilla.source_hashes(doc["origin"], doc["size"]) == before
    if result.returncode:
        return result.returncode
    job, = (root / "build/editor").iterdir()
    data = (job / "project.zmap").read_bytes()
    grouped = json.loads(data)
    assert grouped == store.load("a"*32)
    selected = [r for r in grouped["rooms"] if not r.get("source")]
    assert len(selected) == 6 and len({r["group"] for r in selected}) == 1
    for room in doc["rooms"]:
        if not room.get("source"):
            room["group"] = selected[0]["group"]
    assert grouped == doc, [k for k, v in doc.items() if grouped.get(k) != v]
    summary = json.loads((job / "checks.json").read_bytes())["summary"]
    assert summary["roomChanges"] == dict(added=1, removed=0, updated=0)
    cell = read_cell(job / "lots", *doc["origin"])
    assert len(cell.rooms) == 171 and len(cell.buildings) == 39
    assert cell.buildings[-1] == list(range(165, 171))
    scripts = []
    for kind in ("local", "Workshop"):
        with ZipFile(job / (kind + ".zip")) as archive:
            filename, = [n for n in archive.namelist() if n.endswith("/ZMRooms_KD_IrvingtonRoofCheck.lua")]
            scripts.append(archive.read(filename))
    assert scripts[0] == scripts[1] and scripts[0]
    (root / "Irvington Roof Check.zmap").write_bytes(data)
    print("PASS only group IDs changed, 171 rooms, 39 buildings, matching local and Workshop plans")
    print(job)


if __name__ == "__main__":
    sys.exit(main(Path(sys.argv[1])))
