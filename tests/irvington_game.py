# SPDX-License-Identifier: MPL-2.0
"""Run a cutaway trial in a fresh disposable profile, never on a user save."""
import argparse
import json
from pathlib import Path
from tempfile import mkdtemp
from types import SimpleNamespace

from _paths import ROOT
from editor_export import build
from editor_model import check
import playtest


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    trial = parser.add_mutually_exclusive_group(required=True)
    trial.add_argument("--split", type=Path, help="Original Irvington test .zmap to copy for the control")
    trial.add_argument("--built", type=Path, help="Isolated grouped export from irvington_ui.py")
    args = parser.parse_args()
    parent = ROOT / "build/irvington-tests"
    parent.mkdir(parents=True, exist_ok=True)
    assert parent.resolve() == parent
    if args.split:
        doc = check(json.loads(args.split.read_bytes()))
        assert doc["origin"] == [10, 54] and doc["size"] == [1, 1]
        assert len({r["group"] for r in doc["rooms"] if not r.get("source")}) == 6
        folder = Path(mkdtemp(prefix="control-", dir=parent))
        print(folder, flush=True)
        doc.update(name="Irvington Roof Check", id="KD_IrvingtonRoofCheck")
        build(doc, folder, print)
    else:
        folder = args.built.resolve(strict=True)
        assert folder.is_relative_to(parent)
    info = json.loads((folder / "checks.json").read_bytes())["summary"]
    assert info["id"] == "KD_IrvingtonRoofCheck"
    assert info["roomChanges"] == dict(added=6 if args.split else 1, updated=0, removed=0)
    return playtest.run(SimpleNamespace(
        mod=folder / "local" / info["id"], baseline=False, control=False,
        zone_probe="irvington_split" if args.split else "irvington",
        heat_probe=[2712, 13896, 16, 16], heat_auto=True, timeout=170, reload=False))


if __name__ == "__main__":
    raise SystemExit(main())
