# SPDX-License-Identifier: MPL-2.0
"""Stage an independently playable profile only after verifying the tested files."""
import argparse
from hashlib import sha256
import json
from pathlib import Path
import shutil
from zipfile import ZipFile, ZIP_DEFLATED

from alder import ROOT, Scene
from mapper_paths import DATA
from build_cell import require, verify, write


def digests(root):
    return {p.relative_to(root).as_posix():sha256(p.read_bytes()).hexdigest()
            for p in sorted(root.rglob("*")) if p.is_file()}


def stage(folder, run, name):
    if not name.isalnum() or not name.isascii():
        raise ValueError("Use a new alphanumeric profile name")
    folder = folder.resolve(strict=True)
    run = run.resolve(strict=True)
    require(folder.parent==ROOT/"build" and run.parent==ROOT/"test-environment","Unexpected input")
    scene = Scene("b")
    mod_id = scene.spec["id"]
    mod = folder/"local"/mod_id
    item = folder/"Workshop"/"AlderRest"
    report = json.loads((run/"report.json").read_text())
    require(report["passed"] and report["phase"]=="map" and not report["mapErrors"],"Playtest failed")
    require(report.get("additionalErrorCount")==0 and report["baseline"].startswith("control-"),
            "Review the game's errors against the vanilla control")
    require(json.loads((run/"probe.json").read_text())==scene.probe(),"Wrong playtest")
    hashes = json.loads((folder/"checks.json").read_text())["sha256"]
    for source in (mod,item/"Contents/mods"/mod_id,run/"mods"/mod_id):
        require(hashes==digests(source),f"Changed files in {source}")
    verify(scene,mod/"common/media/maps"/scene.spec["map"])

    out = ROOT/"dist"/name
    profile = DATA/"test-environment"/name
    require(not out.exists() and not profile.exists(),"Choose a new name to preserve existing builds and saves")
    require(out.resolve().is_relative_to(ROOT) and profile.resolve() == profile,"External path")
    out.mkdir(parents=True)
    shutil.copytree(item,out/"Workshop"/item.name)
    shutil.copytree(mod,profile/"mods"/mod_id)
    write(profile/"mods/default.txt",f"VERSION = 1,\nmods\n{{\n    mod = {mod_id},\n}}\nmaps\n{{\n}}")
    write(profile/"mods/reset-mods-42_00.txt","Fresh Build 42 profile")
    require(digests(profile/"mods"/mod_id)==hashes,"Play profile differs from test")
    for base,source in [(mod_id,mod),("Workshop",item)]:
        archive = out/(base+".zip")
        with ZipFile(archive,"x",compression=ZIP_DEFLATED) as z:
            for p in sorted(source.rglob("*")):
                if p.is_file():
                    z.write(p,p.relative_to(source.parent))
        with ZipFile(archive) as z:
            require(z.testzip() is None,"Bad ZIP")
            require({n.split("/",1)[1]:sha256(z.read(n)).hexdigest() for n in z.namelist()}
                    ==digests(source),"Unexpected ZIP content")
    write(out/"verified.json",json.dumps(dict(build=folder.name,test=run.name,files=hashes),indent=2))
    if name == "AlderRest":
        from staged_sample import record
        record(profile, hashes)
    print("Staged",out,"and",profile)


if __name__=="__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("build",type=Path)
    parser.add_argument("profile",type=Path)
    parser.add_argument("--name",default="AlderRest")
    options = parser.parse_args()
    stage(options.build,options.profile,options.name)
