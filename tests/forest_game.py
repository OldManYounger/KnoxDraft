# SPDX-License-Identifier: MPL-2.0
"""Check a real forest stroke against a matched unmodified Solo control and reload.

Run `python tests/playtest.py --control --forest-probe --reload` once for the current game.
Then use `python tests/forest_game.py --reload` or add --stage with a UI build in build/.
"""
from __future__ import annotations

import argparse
from collections import Counter
import json
from pathlib import Path
import subprocess
import sys
from tempfile import mkdtemp
from zipfile import ZipFile

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))

import vanilla
from editor_assets import catalog
from editor_export import build
from editor_model import check


PLOT = (112, 128, 24, 24)
BRUSH = """
import {readFileSync} from "node:fs"
import {World} from "./frontend/model.js"
import {foliageGroups,forestPresets} from "./frontend/foliage.js"
import {createForestStroke} from "./frontend/forest.js"
const {source,catalog,plot,create,trees}=JSON.parse(readFileSync(0,"utf8"))
const groups=foliageGroups(catalog)
const ids=Object.fromEntries(groups.flatMap(g=>g.tiles.map(t=>[t.id,g.id])))
const world=new World(source)
if(create){
  const settings={...forestPresets.find(p=>p.id==="mixed").settings,seed:78,density:80,
    mode:"add",naturalOnly:true,protectZones:true,excluded:[]}
  settings.weights={treeConifers:16,treeHardwoods:18,treeSmall:10,shrubs:14,
    understory:10,wildflowers:12,grass:14,dryGrass:6}
  if(trees){
    settings.weights={treeConifers:32,treeHardwoods:45,treeSmall:23}
    settings.density=100
    settings.spacing=1
  }
  world.begin("Forest")
  const stroke=createForestStroke(world,catalog,groups,settings,{selection:null,reference:[]})
  stroke.fill(plot)
  world.commit()
  if(!stroke.stats.changed)throw Error("Expected a painted woodland")
}
process.stdout.write(JSON.stringify({ids,project:create?world.doc:null}))
"""


def planted(source, create, trees=False):
    """Execute the same browser-independent drawing code used in the desktop editor."""
    data = dict(source=source, catalog=catalog(), plot=PLOT, create=create, trees=trees)
    result = subprocess.run(["node", "--input-type=module", "-e", BRUSH], cwd=ROOT,
                            input=json.dumps(data).encode(), stdout=subprocess.PIPE, check=True)
    parsed = json.loads(result.stdout)
    return parsed["project"], parsed["ids"]


def inspect_packages(stage, doc):
    ident = doc["id"]
    with ZipFile(stage/"local.zip") as local, ZipFile(stage/"Workshop.zip") as workshop:
        items = [name for name in local.namelist() if not name.endswith("/")]
        assert items and any(name.endswith("/world_32_46.lotpack") for name in items)
        for item in items:
            assert local.read(item) == workshop.read(f"{ident}/Contents/mods/{item}"), item
            assert local.read(item) == (stage/"local"/item).read_bytes(), item
        return len(items)


def expected_objects(source, project, ids):
    expected = {}
    a, b, w, h = PLOT
    for x in range(a, a+w):
        for y in range(b, b+h):
            key = f"{x},{y}"
            for layer, tiles in project["layers"].items():
                if not layer.startswith("0_"):
                    continue
                tile = tiles.get(key)
                if tile not in ids or source["layers"].get(layer, {}).get(key) == tile:
                    continue
                pos = (x+8192, y+11776)
                assert pos not in expected, ("Unexpected duplicate planting", pos)
                expected[pos] = tile
    kinds = Counter(ids[tile] for tile in expected.values())
    assert sum(n for k,n in kinds.items() if k.startswith("tree")) > 0
    if not all(k.startswith("tree") for k in kinds):
        assert kinds["shrubs"] and kinds["grass"] and kinds["understory"]
    return expected


def observed(phase):
    rows = {}
    for marker in phase["markers"]:
        if marker.startswith("LEAF|"):
            _, x, y, names = marker.split("|")
            rows[int(x), int(y)] = names.split(",")
    return rows


def forage(phase):
    """Match the stock UI's resolved foraging type, including any overlaid zones."""
    result = {}
    for marker in phase["markers"]:
        if marker.startswith("FORAGE|"):
            _, x, column = marker.split("|")
            for y, tag in enumerate(column.split(","), start=11776+PLOT[1]):
                result[int(x), y] = tag
    assert len(result) == PLOT[2]*PLOT[3] and set(result.values()) != {"Unknown"}, "Run a new forest control"
    return result


def compare(expected, ids, control, live, *, density_probe=False):
    """Require a matching live tree species or plant category on every authored square."""
    groups, exact, new = Counter(), Counter(), Counter()
    species = set()
    failures, retained = [], []
    for pos, tile in expected.items():
        kind, objects = ids[tile], live.get(pos, [])
        groups[kind] += 1
        if kind.startswith("tree"):
            # Only actual IsoTree instances get this prefix in the observer.
            accepted = ("tree:"+tile.rsplit("_",1)[0]+"_",)
            species.add(tile.rsplit("_",1)[0])
        elif kind == "shrubs":
            accepted = ("f_bushes_1_", "vegetation_foliage_01_")
        elif kind in ("dryGrass", "grass"):
            accepted = ("blends_grassoverlays_01_", "e_newgrass_1_")
        else:
            # Seasonal wildflowers can appear as their non-blooming base sprites.
            accepted = ("d_plants_1_",)
        if not any(obj.startswith(accepted) for obj in objects):
            # The dense control checks tree count and spacing. A procedural jumbo
            # can extend from a neighboring unedited tile and retain its stock
            # species. Count it only when that exact IsoTree exists in vanilla.
            if (density_probe and kind.startswith("tree") and objects == control.get(pos)
                    and any(o.startswith("tree:") and "JUMBO" in o for o in objects)):
                retained.append(dict(position=pos, requested=tile, stock=objects))
            else:
                failures.append((pos, tile, objects))
        if tile in objects or "tree:"+tile in objects:
            exact[kind] += 1
        if control.get(pos, []) != objects:
            new[kind] += 1
    assert not failures, (len(failures), failures[:8])
    assert len(species) > 1 and all(new[k] for k in groups), (species, new)
    trees = sum(n for k, n in groups.items() if k.startswith("tree"))
    print(f"Matched {len(expected)} plants, {trees} live trees, {len(species)} species, "
          f"{sum(exact.values())} exact sprites and {sum(new.values())} changes from control")
    if retained:
        print(f"Retained {len(retained)} stock jumbo trees in place of requested species", retained[:5])
    return dict(matched=groups, sameSprite=exact, changedFromControl=new,
                treeSpecies=sorted(species), stockJumboConflicts=retained)


def observe(stage, doc, folder, reload):
    command = [sys.executable, "-B", "-u", "tests/playtest.py", "--mod", str(stage/"local"/doc["id"]),
               "--forest-probe", "--heat-auto", "--timeout", "220"]
    if reload:
        command.append("--reload")
    with (folder/"observer.log").open("w", encoding="utf-8") as stream:
        with subprocess.Popen(command, cwd=ROOT, text=True, errors="replace",
                              stdout=subprocess.PIPE, stderr=subprocess.STDOUT) as proc:
            for line in proc.stdout:
                stream.write(line)
                stream.flush()
                if line.startswith(("Profile: ", "ZMTEST|CHECK|", "ZMTEST|TREES|", "ZMTEST|RESULT|")):
                    print(line.strip(), flush=True)
    assert proc.returncode == 0, "See "+str(folder/"observer.log")
    profile = Path(next(s[9:] for s in (folder/"observer.log").read_text(encoding="utf-8").splitlines()
                        if s.startswith("Profile: "))).resolve(strict=True)
    assert profile.parent == ROOT/"test-environment"
    return profile, json.loads((profile/"report.json").read_bytes())


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    fixture = parser.add_mutually_exclusive_group()
    fixture.add_argument("--stage", type=Path, help="Test a mixed forest UI build in cell 32,46")
    fixture.add_argument("--trees", action="store_true", help="Use trees only at 100% density, spacing 1")
    parser.add_argument("--reload", action="store_true", help="Also check a non-debug reload")
    args = parser.parse_args()
    folder = Path(mkdtemp(dir=ROOT/"build", prefix="forest-game-"))
    print(folder, flush=True)
    source = vanilla.import_cells([32,46],[1,1])
    project, ids = planted(source, not args.stage, args.trees)
    try:
        if args.stage:
            stage = args.stage.resolve(strict=True)
            assert stage.is_relative_to(ROOT/"build")
        else:
            stage = folder
            build(check(project), stage, print)
        doc = check(json.loads((stage/"project.zmap").read_bytes()))
        assert doc["origin"] == [32,46] and doc["size"] == [1,1]
        vanilla.verify_source(doc)
        matching = inspect_packages(stage, doc)
        expected = expected_objects(source, doc, ids)
        if args.trees:
            assert all(ids[t].startswith("tree") for t in expected.values())
        print("Expected", len(expected), Counter(ids[t] for t in expected.values()), flush=True)
        profile, report = observe(stage, doc, folder, args.reload)
        phases = {"fresh":report}
        if args.reload:
            phases["reload"] = report["reload"]
        evidence = dict(stage=str(stage), profile=str(profile), matchingFiles=matching, plot=PLOT,
                        verifiedSources=len(doc["vanilla"]["hashes"]), phases={})
        for name, phase in phases.items():
            assert phase["passed"] and phase["baseline"] and phase["additionalErrorCount"] == 0
            baseline = ROOT/"test-environment"/phase["baseline"]/"report.json"
            if name == "fresh" and not baseline.exists():
                baseline = baseline.with_name("fresh-report.json")
            control = json.loads(baseline.read_bytes())
            for result in (control, phase):
                assert "CHECK|forest_squares|PASS|576" in result["markers"], "Need a matching forest control"
                assert not result["debug"] or name == "fresh"
            print(name, phase["baseline"])
            zones = forage(phase)
            assert zones == forage(control), "In-game foraging zones changed"
            print("Unchanged foraging zones", Counter(zones.values()))
            evidence["phases"][name] = compare(expected, ids, observed(control), observed(phase),
                                               density_probe=args.trees)
            evidence["phases"][name]["foraging"] = Counter(zones.values())
        (folder/"verification.json").write_text(json.dumps(evidence, indent=2), encoding="utf-8")
    finally:
        vanilla.verify_source(source)
    print("PASS game forest, archives and installed source hashes")


if __name__ == "__main__":
    main()
