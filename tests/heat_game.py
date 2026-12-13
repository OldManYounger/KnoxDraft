# SPDX-License-Identifier: MPL-2.0
"""Build and verify a Rosewood zombie heat override in isolated B42 Solo clients.

Run with --control --reload for a fresh vanilla comparison and a non-debug reload.
Without --control the observer looks for an existing matching control.
"""
import argparse
from hashlib import sha256
import json
from pathlib import Path
import re
import subprocess
import sys
import tempfile

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))

from editor_export import build
from vanilla import import_cells, source_hashes, verify_source


AREA = [8352, 11872, 32, 72]
CHUNKS = [(i, j) for i in range(20, 24) for j in range(12, 21)]


def require(ok, message):
    if not ok:
        raise AssertionError(message)


def project(path, intensity):
    if path:
        doc = json.loads(path.read_bytes())
        require(doc.get("origin") == [32, 46] and doc.get("size") == [1, 1] and "vanilla" in doc,
                "Expected a vanilla copy of cell 32,46")
    else:
        doc = import_cells([32, 46], [1, 1])
        for i, j in CHUNKS:
            doc["heat"][f"{i},{j}"] = intensity
    verify_source(doc)
    require(all(doc["heat"].get(f"{i},{j}") == intensity for i, j in CHUNKS),
            f"All 36 target chunks must already have heat {intensity} in the selected project")
    return doc


def observe(folder, args, mod=None, neighbor=None):
    label = "mod" if mod else "control"
    log = folder / f"{label}.log"
    mode = ["--mod", str(mod), "--heat-auto"] if mod else ["--control"]
    command = [sys.executable, "-B", "tests/playtest.py", *mode, "--heat-probe", *map(str, AREA),
               "--heat-seed", str(args.seed), "--timeout", str(args.timeout)]
    if neighbor:
        if not mod:
            command.append("--heat-auto")
        command += ["--heat-neighbor", str(neighbor)]
    if args.reload:
        command.append("--reload")
    print(f"Starting {label} observer, log at {log}", flush=True)
    with log.open("w", encoding="utf-8") as output:
        with subprocess.Popen(command, cwd=ROOT, stdout=subprocess.PIPE, stderr=subprocess.STDOUT,
                              text=True, errors="replace") as proc:
            for line in proc.stdout:
                output.write(line)
                output.flush()
                if line.startswith(("Profile: ", "ZMTEST|ZEDS|", "ZMTEST|RESULT|")):
                    print(line.rstrip(), flush=True)
    require(proc.returncode == 0, f"{label} observer failed. See {log}")
    profile = next(line[9:] for line in log.read_text(encoding="utf-8").splitlines() if line.startswith("Profile: "))
    profile = Path(profile).resolve(strict=True)
    require(profile.parent == ROOT/"test-environment", "Observer ran outside the test environment")
    return json.loads((profile/"report.json").read_bytes())


def verify(report, intensity):
    require(report["passed"], f"Game checks failed in {report['profile']}")
    heat = report["heat"]
    expected = sorted([32*256+i*8, 46*256+j*8, intensity] for i, j in CHUNKS)
    require(heat["area"] == AREA and sorted(heat["chunks"]) == expected,
            "Game did not register the expected density at all 36 target positions")
    samples = heat["samples"]
    require(len(samples) >= 3 and all(row["loadedChunks"] == len(CHUNKS) for row in samples),
            "Incomplete population observations")
    peak = max(row["outdoor"] for row in samples)
    require(peak == heat["peakOutdoor"] and (peak > 0 if intensity else peak == 0),
            f"Unexpected outdoor population {peak} at heat {intensity}")
    if intensity:
        require(report["baseline"] and report["additionalErrorCount"] == 0 and not report["mapErrors"],
                "Missing matching control or extra game errors")
        require(len(heat["neighboringCells"]) == 4 and heat["neighboringCells"] == heat["expectedCells"],
                "Live room or building counts differ from the control")
        for marker in ("activated", "restored"):
            require(any(re.search(rf"\b{marker}\b", line, re.I) for line in report["heatLog"]),
                    f"Missing {marker} marker from the heat mod")
    return dict(profile=report["profile"], peakOutdoor=peak, samples=samples, chunks=len(expected),
                neighboringCells=heat["neighboringCells"], heatLog=report["heatLog"],
                lotDirectories=report["lotDirectories"], additionalErrors=report.get("additionalErrorCount"))


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--intensity", type=int, default=4, help="1-255. High values can spawn thousands of zombies")
    parser.add_argument("--project", type=Path, help="Read an already painted 32,46 .zmap unchanged")
    parser.add_argument("--control", action="store_true", help="Run matching vanilla control first")
    parser.add_argument("--zones", action="store_true", help="Remove a vanilla stall and verify a neighboring one")
    parser.add_argument("--neighbor", action="store_true", help="Load a separate overlay in the same 300-square area")
    parser.add_argument("--reload", action="store_true", help="Also check an exact save copy without debug")
    parser.add_argument("--seed", type=int, default=4242)
    parser.add_argument("--timeout", type=int, default=300, help="Seconds per client")
    args = parser.parse_args()
    if not 1 <= args.intensity <= 255:
        parser.error("intensity must be between 1 and 255")
    before = source_hashes([31, 45], [2, 2])
    original = sha256(args.project.read_bytes()).hexdigest() if args.project else None
    doc = project(args.project, args.intensity)
    if args.zones:
        if args.project:
            parser.error("--zones uses a new imported fixture")
        from atlas import zone_overlay
        target, = [row for row in zone_overlay(doc["origin"], doc["size"])
                   if row["type"] == "ParkingStall" and row["box"] == [149,26,5,3]]
        require(target["removable"], "Expected removable vanilla parking stall")
        doc["removedZones"] = [target["id"]]
    base = ROOT/"build"
    base.mkdir(exist_ok=True)
    require(base.resolve().parent == ROOT, "Expected project-local build directory")
    folder = Path(tempfile.mkdtemp(dir=base, prefix="heat-play-"))
    print(folder, flush=True)
    evidence = dict(build=str(folder), intensity=args.intensity, area=AREA, seed=args.seed,
                    originalProjectHash=original, sourceHashes=before)
    try:
        result = build(doc, folder, print)
        require(json.loads((folder/"project.zmap").read_bytes()) == doc, "Build changed the input document")
        neighbor = None
        if args.neighbor:
            # B42 ties procedural basement placement to the owning map. Keep
            # the same unpainted neighboring overlay in the reference game.
            other = import_cells([31,46], [1,1])
            other["name"], other["id"] = "Adjacent Heat", "ZM_AdjacentHeat"
            (folder/"unchanged").mkdir()
            clean = build(other, folder/"unchanged", print)
            require(clean["native"]["identical"] == 3 and not clean.get("heatChanges"), "Expected untouched peer")
            neighbor = folder/"unchanged/local"/other["id"]
        if args.control or args.neighbor:
            control = observe(folder, args, neighbor=neighbor)
            evidence["control"] = verify(control, 0)
            if args.zones:
                require("PARKING|true|true" in control["markers"], "Missing vanilla parking in control")
            if args.reload:
                evidence["controlReload"] = verify(control["reload"], 0)
        if args.neighbor:
            other["heat"]["30,14"] = 6
            (folder/"neighbor").mkdir()
            peer = build(other, folder/"neighbor", print)
            require(peer["heatChanges"]["chunks"] == 1, "Expected neighboring heat override")
            neighbor = folder/"neighbor/local"/other["id"]
        report = observe(folder, args, folder/"local"/doc["id"], neighbor)
        phases = {"fresh": report}
        if args.reload:
            phases["reload"] = report["reload"]
        for phase, data in phases.items():
            evidence[phase] = verify(data, args.intensity)
            if args.zones:
                require("PARKING|false|true" in data["markers"], "Expected only the selected stall to be absent")
                evidence[phase]["removedStall"] = doc["removedZones"][0]
            if neighbor:
                dirs = data["lotDirectories"]
                for project_info in (peer, result):
                    pos = dirs.index(project_info["map"])
                    require(dirs[pos+1] == project_info["id"]+"_HeatSlot", "Population slot separated from map")
                    for event in ("activated","restored"):
                        require(project_info["map"]+" | "+event in data["heatLog"], "Missing " + event)
    finally:
        verify_source(doc)
        require(source_hashes([31, 45], [2, 2]) == before, "Installed source files changed")
        if args.project:
            require(sha256(args.project.read_bytes()).hexdigest() == original, "Original project changed")
    (folder/"verification.json").write_text(json.dumps(evidence, indent=2), encoding="utf-8")
    print("PASS Rosewood population and source integrity", folder/"verification.json")


if __name__ == "__main__":
    main()
