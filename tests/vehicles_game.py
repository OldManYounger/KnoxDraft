# SPDX-License-Identifier: MPL-2.0
"""Compare map-generated vehicle and zone edits with a disposable stock Solo run."""
from pathlib import Path
import argparse
import json
import subprocess
import sys
from tempfile import mkdtemp


ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0,str(ROOT))

import vanilla
from atlas import zone_overlay
from editor_export import build
from editor_model import check


def fixture():
    doc = vanilla.import_cells([32,46],[1,1])
    rows = zone_overlay(doc["origin"],doc["size"])
    parking, = [r for r in rows if r["box"]==[149,26,5,3] and r["type"]=="ParkingStall"]
    bar, = [r for r in rows if r["box"]==[88,7,25,20] and r["type"]=="ZombiesType"]
    doc["editedZones"] = {
        parking["id"]:{**parking["record"], "y":11805,"name":"police",
                       "properties":{"Direction":"W","FaceDirection":True}},
        bar["id"]:{**bar["record"], "name":"Factory","width":22},
    }
    doc["gameplay"] = [dict(kind="parking",box=[100,46,6,5],value="N",vehicle=dict(distribution="fire"))]
    for y,model,direction in ((46,"Base.Van","N"),(58,"Base.CarLightsPolice","S")):
        settings=dict(spawnRate=100,vehicles=[dict(id=model,weight=100,skin=-1)],
                      baseVehicleQuality=0.9,chanceToSpawnKey=95,chanceToPartDamage=10,
                      chanceToSpawnNormal=0,chanceToSpawnSpecial=0,chanceToSpawnBurnt=0)
        doc["gameplay"].append(dict(kind="parking",box=[111,y,36,5],value=direction,
                                    vehicle=dict(distribution="medium",faceDirection=True,custom=settings)))
    # The test surface is a paved car park in this project copy only.
    for y in range(44,65):
        for x in range(99,148):
            p = f"{x},{y}"
            for layer,tiles in doc["layers"].items():
                if layer.startswith("0_"):
                    tiles.pop(p,None)
            doc["layers"]["0_Floor"][p] = "blends_street_01_80"
    return check(doc)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--stage", type=Path, help="Use the exact tested browser export")
    parser.add_argument("--reload", action="store_true")
    parser.add_argument("--mix", action="store_true", help="Use a weighted pool and additional authored zones")
    args = parser.parse_args()
    if args.stage and args.mix:
        parser.error("Mixed verification requires a fresh fixture.")
    folder = Path(mkdtemp(dir=ROOT/"build",prefix="vehicles-game-"))
    print(folder,flush=True)
    stage = folder
    if args.stage:
        stage = args.stage.resolve(strict=True)
        assert stage.is_relative_to(ROOT/"build")
        doc = check(json.loads((stage/"project.zmap").read_bytes()))
    else:
        doc = fixture()
        if args.mix:
            doc["gameplay"][1]["vehicle"]["custom"].update(forceSpawn=True,spawnRate=0,
                vehicles=[dict(id="Base.Van",weight=3),dict(id="Base.StepVan",weight=1)])
            doc["gameplay"].extend([
                dict(kind="zone",value="ZombiesType",name="Bar",box=[118,52,5,3]),
                dict(kind="spawn",value="doctor",box=[120,53,1,1]),
                dict(kind="street",value="New Lane",width=5,axis="x",box=[100,52,44,3]),
                dict(kind="map",value="Industrial",box=[100,52,5,3]),
            ])
        build(doc,folder,print)
    vanilla.verify_source(doc)
    summary = json.loads((stage/"checks.json").read_bytes())["summary"]
    assert summary["vehicleDistributions"] == 2
    assert summary["companions"]["editedZones"] == 2
    command = [sys.executable,"-B","-u","tests/playtest.py","--mod",str(stage/"local"/doc["id"]),
               "--vehicle-mix" if args.mix else "--vehicle-probe","--heat-auto","--timeout","220"]
    if args.reload:
        command.append("--reload")
    try:
        with (folder/"observer.log").open("w",encoding="utf-8") as stream:
            with subprocess.Popen(command,cwd=ROOT,text=True,errors="replace",
                                  stdout=subprocess.PIPE,stderr=subprocess.STDOUT) as proc:
                for line in proc.stdout:
                    stream.write(line)
                    stream.flush()
                    if line.startswith(("Profile: ","ZMTEST|CHECK|","ZMTEST|CAR|","ZMTEST|RESULT|")):
                        print(line.strip(),flush=True)
        assert proc.returncode == 0,"See "+str(folder/"observer.log")
        profile = Path(next(s[9:] for s in (folder/"observer.log").read_text(encoding="utf-8").splitlines()
                            if s.startswith("Profile: "))).resolve(strict=True)
        assert profile.parent == ROOT/"test-environment"
        report = json.loads((profile/"report.json").read_bytes())
        for phase in [report]+([report["reload"]] if args.reload else []):
            assert phase["passed"] and phase["baseline"] and phase["additionalErrorCount"] == 0
        (folder/"verification.json").write_text(json.dumps(dict(stage=str(stage),game=str(profile),
                        reload=args.reload,summary=summary),indent=2),encoding="utf-8")
    finally:
        vanilla.verify_source(doc)
    print("PASS natural vehicle spawns, moved parking, neighboring zone and original hashes")


if __name__=="__main__":
    main()
