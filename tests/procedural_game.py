# SPDX-License-Identifier: MPL-2.0
"""Compare a mixed birch stand, a pine stand and a fixed hemlock strip in Solo.

First run tests/playtest.py --control --forest-probe --reload for this game build.
Then run tests/procedural_game.py --reload. Use --prepare to check only the export.
"""
from __future__ import annotations

import argparse
from collections import Counter
import json
from pathlib import Path
import re
import subprocess
from tempfile import mkdtemp

from PIL import Image

from _paths import ROOT
from forest_game import PLOT, forage, inspect_packages, observe, observed
from cell_reader import read_cell
from editor_assets import catalog
from editor_export import build
from editor_model import check
import vanilla


BRUSH = """
import {readFileSync} from "node:fs"
import {World} from "./frontend/model.js"
import {foliageGroups,forestPresets} from "./frontend/foliage.js"
import {createForestStroke} from "./frontend/forest.js"
const {source,catalog}=JSON.parse(readFileSync(0,"utf8"))
const world=new World(source),groups=foliageGroups(catalog)
const mix=forestPresets.find(p=>p.id==="mixed")
function paint(box,biome){
  const settings={...mix.settings,generation:biome?"procedural":"fixed",biome:biome||230,
    jumbo:50,seed:78,density:100,spacing:1,mode:"add",naturalOnly:true,protectZones:true,
    weights:{treeConifers:100},excluded:["e_virginiapine_1_3"]}
  world.begin("Forest")
  const stroke=createForestStroke(world,catalog,groups,settings)
  stroke.fill(box)
  world.commit()
  if(!stroke.stats.changed)throw Error("Empty test plot")
}
paint([116,148,20,4],null)
paint([112,128,12,20],230)
paint([124,128,12,20],153)
process.stdout.write(JSON.stringify(world.doc))
"""


def prepare(folder, source):
    payload = json.dumps(dict(source=source, catalog=catalog())).encode()
    result = subprocess.check_output(["node", "--input-type=module", "-e", BRUSH], cwd=ROOT, input=payload)
    build(check(json.loads(result)), folder, print)
    doc = check(json.loads((folder/"project.zmap").read_bytes()))
    matching = inspect_packages(folder, doc)
    sites = {}
    maps = folder/"local"/doc["id"]/"common/media/maps"
    data = next(maps.glob("*/world_32_46.lotpack")).parent
    cell = read_cell(data, 32, 46)
    original = vanilla.SOURCE/"maps/biomemap_32_46.png"
    with Image.open(original) as image, Image.open(data/"maps"/original.name) as exported:
        base = image.convert("RGB")
        for key, tile in doc["layers"]["0_Vegetation"].items():
            if tile == source["layers"]["0_Vegetation"].get(key):
                continue
            x, y = map(int, key.split(","))
            assert PLOT[0] <= x < PLOT[0]+PLOT[2] and PLOT[1] <= y < PLOT[1]+PLOT[3]
            red = doc["proceduralTrees"].get(key, 64)
            assert red == (64 if y >= 148 else 230 if x < 124 else 153)
            if red == 64:
                assert tile == "e_canadianhemlock_1_3"
            assert tile in cell.tiles[x, y, 0]
            assert exported.getpixel((x, y)) == (red, *base.getpixel((x, y))[1:])
            sites[8192+x, 11776+y] = (red, tile)
    print("Planted", Counter(sites.values()), flush=True)
    for red in (230, 153):
        tiles = [tile for n, tile in sites.values() if n == red]
        assert len(tiles) >= 10 and any(t.startswith("jumbo_tree") for t in tiles)
        assert any(t.startswith("vegetation_trees") for t in tiles)
    assert sum(n == 64 for n, _ in sites.values()) >= 3
    return doc, sites, matching


def species(objects):
    # Only the Lua observer's actual IsoTree instances have the tree: prefix.
    return [m[1] for obj in objects if (m := re.match(r"tree:e_([a-z]+)(?:JUMBO(?:XX?L)?)?_", obj))]


def compare(sites, phase):
    assert phase["passed"] and phase["baseline"] and phase["additionalErrorCount"] == 0
    baseline = ROOT/"test-environment"/phase["baseline"]/"report.json"
    control = json.loads(baseline.read_bytes())
    for run in (control, phase):
        assert "CHECK|forest_squares|PASS|576" in run["markers"], "Need a matching forest control"
    assert forage(phase) == forage(control), "In-game foraging changed"
    before, after = observed(control), observed(phase)
    assert not any("jumbo_tree_" in obj or "vegetation_trees_" in obj
                   for pos in sites for obj in after.get(pos, [])), "Unresolved procedural marker"
    summary = dict(plotTrees=sum(len(species(row)) for row in after.values()),
                   controlTrees=sum(len(species(row)) for row in before.values()),
                   outsidePaint=Counter(name for pos, row in after.items() if pos not in sites
                                        for name in species(row)))
    print("Live trees across plot", summary, flush=True)
    for red in (230, 153, 64):
        area = [pos for pos, (biome, _) in sites.items() if biome == red]
        trees = Counter(name for pos in area for name in species(after.get(pos, [])))
        stock = Counter(name for pos in area for name in species(before.get(pos, [])))
        new = Counter(name for pos in area for name in species(after.get(pos, []))
                      if name not in species(before.get(pos, [])))
        summary[red] = dict(squares=len(area), trees=trees, control=stock, new=new)
        if red != 64:
            kinds = Counter("jumbo" if sites[pos][1].startswith("jumbo_tree") else "regular"
                            for pos in area if species(after.get(pos, [])))
            summary[red]["liveMarkerKinds"] = kinds
            assert kinds["jumbo"] and kinds["regular"], (red, kinds)
        print(red, summary[red], flush=True)
    # WorldGen can place rocks, shrubs or nothing, and large trees can extend
    # from a neighboring square. Check biome-specific outcomes at marker sites.
    birch, pine, fixed = (summary[n]["new"] for n in (230, 153, 64))
    assert birch["riverbirch"] and sum(birch[k] for k in ("redmaple", "americanlinden", "dogwood"))
    assert pine["virginiapine"] >= 2 and pine["virginiapine"] > birch["virginiapine"]
    assert fixed["canadianhemlock"] == summary[64]["squares"]
    return summary


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    mode = parser.add_mutually_exclusive_group()
    mode.add_argument("--reload", action="store_true", help="Check a non-debug reload of the same save")
    mode.add_argument("--prepare", action="store_true", help="Export and inspect without starting a client")
    args = parser.parse_args()
    folder = Path(mkdtemp(dir=ROOT/"build", prefix="procedural-game-"))
    print(folder, flush=True)
    source = vanilla.import_cells([32, 46], [1, 1])
    # Protect the actual observer start by using it as the project spawn.
    source["spawn"] = [124, 140, 0]
    try:
        doc, sites, matching = prepare(folder, source)
        if args.prepare:
            print("PASS export only")
            return
        # The shared playtest runner locks the game slot, checks tasklist, and
        # waits for its isolated client to exit before the optional reload.
        profile, report = observe(folder, doc, folder, args.reload)
        evidence = dict(profile=str(profile), matchingFiles=matching, plot=PLOT, fresh=compare(sites, report))
        if args.reload:
            phase = report["reload"]
            assert not phase["debug"]
            evidence["reload"] = compare(sites, phase)
            fresh, replay = observed(report), observed(phase)
            assert all(species(fresh.get(p, [])) == species(replay.get(p, [])) for p in sites)
        (folder/"verification.json").write_text(json.dumps(evidence, indent=2), encoding="utf-8")
    finally:
        vanilla.verify_source(source)
    print("PASS native procedural trees, fixed controls, foraging, archives and installed source hashes")


if __name__ == "__main__":
    main()
