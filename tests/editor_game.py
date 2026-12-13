# SPDX-License-Identifier: MPL-2.0
"""Check the exact map staged by the browser, including a newly painted square."""
import json
from pathlib import Path
import subprocess
import sys

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))

from alder import Scene
from editor_model import starter, ensure


def main():
    test = ROOT / "build/browser-tests"
    info = json.loads((test / "tested-build.json").read_text(encoding="utf-8"))
    folder = Path(info["folder"]).resolve(strict=True)
    ensure(folder.parent == test / "build/editor", "Use a project-local test export")
    doc = json.loads((folder / "project.zmap").read_text(encoding="utf-8"))
    ensure(doc["id"] == "ZM_AlderRestEditor", "Start with the Alder Rest editor test")
    probe = Scene("b").probe()
    probe.update(id=doc["id"], markerX=11130, markerY=8315)
    for y in (123, 124):
        key = f"122,{y}"
        ensure(starter()["layers"]["0_Floor"][key] != probe["markerTile"]
               and doc["layers"]["0_Floor"][key] == probe["markerTile"], "Browser edit missing")
    mod = folder / "local" / doc["id"]
    (mod.parent / "probe.json").write_text(json.dumps(probe), encoding="utf-8")
    return subprocess.call([sys.executable, "-B", str(ROOT / "tests/playtest.py"),
                            "--mod", str(mod), "--timeout", "155"], cwd=ROOT)


if __name__ == "__main__":
    sys.exit(main())
