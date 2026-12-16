# SPDX-License-Identifier: MPL-2.0
"""Create a mixed basement map and observe stairs and room geometry in an isolated B42 game.

Use tests/playtest.py --control --heat-probe 8000 11888 32 24 before the imported fixture.
Run this file with --prepare for an offline build. Each --reload waits for the fresh game to exit.
"""
import argparse
import json
from pathlib import Path
import subprocess
import tempfile

from _paths import ROOT
from cell_reader import read_cell
from editor_export import build
import playtest
import vanilla


BUILD = """
import {readFileSync} from "node:fs"
import {World,newWorld} from "./frontend/model.js"
import {designBuilding,placePlan,editFloorOpening} from "./frontend/buildings.js"
const doc=JSON.parse(readFileSync(0,"utf8"))||newWorld("Basement Blank","KD_Blank",[18,26],[1,1],"blends_natural_01_38")
const world=new World(doc)
world.begin("Test houses")
placePlan(world,designBuilding({width:8,height:7,basements:2}),54,117,{replace:true})
placePlan(world,designBuilding({width:10,height:10}),90,117,{replace:true})
if(doc.id==="KD_Retrofit"){
  placePlan(world,designBuilding({width:8,height:6,basements:1,basementOnly:true}),74,122)
}
editFloorOpening(world,[57,119,1,2],0,"cut")
editFloorOpening(world,[57,119,1,1],0,"fill",{material:"oak"})
world.commit()
doc.spawn=[57,121,0]
doc.gameplay=[{kind:"basement",box:[90,117,10,10],stairX:1,stairY:1,value:"N",access:"ba_interior_north_06"}]
if(!doc.vanilla)delete doc.gameplay[0].access
process.stdout.write(JSON.stringify(doc))
"""


def selected(path, cell=(31, 46)):
    from struct import unpack_from
    data = path.read_bytes()
    magic, world, version, count = unpack_from(">4sIII", data)
    assert magic == b"BSMT" and version == 1
    records = []
    offset = 16
    for _ in range(count):
        x, y, z, w, h, n = unpack_from(">iiihhH", data, offset)
        offset += 18
        name = data[offset:offset+n].decode()
        offset += n
        if (x//256, y//256) == cell:
            records.append([x, y, z, w, h, name])
    return records


def fixture(blank=False, retrofit=False):
    source = None if blank else vanilla.import_cells([31,46], [1,1])
    if source:
        source.update(id="KD_Retrofit" if retrofit else "KD_Basements", name="Basement Test")
    result = subprocess.run(["node", "--input-type=module", "-e", BUILD], cwd=ROOT,
                            input=json.dumps(source).encode(), stdout=subprocess.PIPE, check=True)
    doc = json.loads(result.stdout)
    folder = Path(tempfile.mkdtemp(prefix="basements-", dir=ROOT/"build"))
    print(folder,flush=True)
    info = build(doc, folder, print)
    cell = read_cell(folder/"lots", *doc["origin"])
    assert all((60, y, 0) not in cell.tiles for y in range(118,121))
    assert (57,120,0) not in cell.tiles
    assert (57,119,0) in cell.tiles and cell.min_z <= -2
    assert info["basements"] == dict(registered=1 if blank or retrofit else 2, authored=1)
    if retrofit:
        assert all((80, y, 0) not in cell.tiles for y in range(123,126))
        assert (80, 122, 0) in cell.tiles
    return doc, folder


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--prepare", action="store_true")
    mode = parser.add_mutually_exclusive_group()
    mode.add_argument("--blank", action="store_true")
    mode.add_argument("--retrofit", action="store_true")
    parser.add_argument("--reload", action="store_true")
    args = parser.parse_args()
    doc, folder = fixture(args.blank, args.retrofit)
    if args.prepare:
        return 0
    x, y = (n*256 for n in doc["origin"])
    args.mod = folder/"local"/doc["id"]
    args.control = args.baseline = False
    args.timeout = 165
    args.heat_auto = True
    args.zone_probe = "basements"
    args.heat_probe = [x+64, y+112, 32, 24]
    rc = playtest.run(args)
    if not args.blank:
        vanilla.verify_source(doc)
    return rc


if __name__ == "__main__":
    raise SystemExit(main())
