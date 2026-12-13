# SPDX-License-Identifier: MPL-2.0
"""Test the browser's room deletion together with an independent stock polygon removal."""
import argparse
import json
from pathlib import Path
import subprocess
import sys
from tempfile import mkdtemp

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))

from atlas import zone_overlay
from editor_export import build
from vanilla import import_cells, verify_source


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--reload", action="store_true", help="Also check a non-debug copy of the save")
    args = parser.parse_args()
    reports = sorted((ROOT/"build/zone-tests").glob("run-*/verification.json"), key=lambda p:p.stat().st_mtime)
    runs = [(p, json.loads(p.read_bytes())) for p in reports]
    matches = [(p, result) for p, result in runs if result.get("build") and result.get("polygon")]
    assert matches, "First run tests/zones_ui.py to generate the map-click fixture."
    path, result = matches[-1]
    stage = Path(result["build"]).resolve(strict=True)
    assert stage.parent == path.parent/"build/editor"
    room = json.loads((stage/"project.zmap").read_bytes())
    assert room["origin"] == [35,35] and result["reference"] in room["removedZones"]
    verify_source(room)
    target, = [row for row in zone_overlay([41,39], [1,1])
               if row["id"] == result["polygon"] and row["name"] == "Factory"]
    polygon = import_cells([41,39], [1,1])
    polygon["removedZones"] = [target["id"]]
    folder = Path(mkdtemp(dir=ROOT/"build", prefix="zone-game-"))
    print(folder, flush=True)
    summary = build(polygon, folder, print)
    assert summary["companions"]["removedZones"] == 1
    command = [sys.executable, "-B", "tests/playtest.py", "--mod", str(stage/"local"/room["id"]),
               "--zone-probe", "--heat-auto", "--heat-neighbor", str(folder/"local"/polygon["id"]),
               "--timeout", "220"]
    if args.reload:
        command.append("--reload")
    try:
        with (folder/"observer.log").open("w", encoding="utf-8") as out:
            with subprocess.Popen(command, stdout=subprocess.PIPE, stderr=subprocess.STDOUT, cwd=ROOT,
                                  text=True, errors="replace") as proc:
                for line in proc.stdout:
                    out.write(line)
                    out.flush()
                    if line.startswith(("Profile: ", "ZMTEST|CHECK|", "ZMTEST|RESULT|")):
                        print(line.strip(), flush=True)
        assert proc.returncode == 0, "See " + str(folder/"observer.log")
        profile = next(line[9:] for line in (folder/"observer.log").read_text(encoding="utf-8").splitlines()
                       if line.startswith("Profile: "))
        profile = Path(profile).resolve(strict=True)
        assert profile.parent == ROOT/"test-environment"
        report = json.loads((profile/"report.json").read_bytes())
        for phase in [report] + ([report["reload"]] if args.reload else []):
            assert phase["passed"] and phase["baseline"] and phase["additionalErrorCount"] == 0
            log = (Path(phase["profile"])/"console.txt").read_text(encoding="utf-8", errors="replace")
            for project in (room, polygon):
                assert "ZMZONE|applied|" + project["id"] + "|1" in log
            assert "ZMROOM | " in log and " | verified 1 building updates" in log
        (folder/"verification.json").write_text(json.dumps(dict(ui=str(path), game=profile.as_posix(),
                    polygon=target["id"], reload=args.reload), indent=2), encoding="utf-8")
    finally:
        verify_source(room)
        verify_source(polygon)
    print("PASS loaded squares, room index, upper floor, neighboring polygons and original source hashes")


if __name__ == "__main__":
    main()
