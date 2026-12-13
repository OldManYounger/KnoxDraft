# SPDX-License-Identifier: MPL-2.0
"""Check an edited vanilla home, plus the game's real Workshop contents validator. Offline only."""
import json
from pathlib import Path
import subprocess
import sys
import tempfile

ROOT=Path(__file__).resolve().parents[1]
sys.path.insert(0,str(ROOT))
from alder import Scene
from vanilla import import_cells,verify_source
from editor_export import build


def main():
    group="--group" in sys.argv
    d=import_cells([34,34],[2,2]) if group else import_cells([35,35],[1,1])
    offset=256 if group else 0
    d["spawn"]=[13+offset,238+offset,0]
    d["gameplay"]=[dict(kind="parking",box=[24+offset,238+offset,3,5],value="N")]
    marker="floors_interior_carpet_01_0"
    pos=f"{14+offset},{238+offset}"
    assert d["layers"]["0_Floor"][pos]!=marker
    d["layers"]["0_Floor"][pos]=marker
    if group:
        d["layers"]["0_Floor"]["255,494"]="blends_street_01_80"
    heat="--heat" in sys.argv
    if heat:
        assert group and "--designer" not in sys.argv, "The heat check crosses a cell seam. Use --group."
        assert not d["heat"].get("31,62") and d["heat"]["32,62"] > 0
        d["heat"].update({"31,62":4,"32,62":0})
    rooms="--rooms" in sys.argv
    if rooms:
        d["rooms"]=[r for r in d["rooms"] if r["source"]!="v35_35_2"]
        for r in d["rooms"]:
            if r["source"]=="v35_35_0":
                r["name"]="library"
                if r["y"]==237+offset:
                    r["w"]=3
        pair="building-"+"c"*32
        for name,x,y,w,h,token in (("storage",17,241,2,2,"v35_35_0"),
                                    ("office",26,240,3,3,pair),("kitchen",29,240,3,3,pair)):
            d["rooms"].append(dict(name=name,x=x+offset,y=y+offset,w=w,h=h,z=0,group=token))
    designed="--designer" in sys.argv
    if designed:
        assert not (group or rooms)
        results=sorted((ROOT/"build/room-tests").glob("run-*/verification.json"),key=lambda p:p.stat().st_mtime)
        assert results, "First run tests/rooms_ui.py"
        original=Path(json.loads(results[-1].read_text())["build"]).resolve()
        assert original.parent==results[-1].resolve().parent/"build/editor"
        d=json.loads((original/"project.zmap").read_bytes())
    folder=Path(tempfile.mkdtemp(dir=ROOT/"build",prefix="vanilla-play-"))
    print(folder,flush=True)
    result=build(d,folder,print)
    from vanilla import GAME
    home=folder/"validator"
    home.mkdir()
    subprocess.run(["java",f"-Duser.home={home}",f"-Djava.io.tmpdir={home}",
                    "-cp",str(GAME/"projectzomboid.jar"),"tests/CheckWorkshop.java",
                    str(folder/"Workshop"/d["id"])],cwd=ROOT,check=True)
    probe=Scene("b").probe()
    probe.update(nativeCheck=True,group=group,id=d["id"],map=result["map"],room="livingroom",
                 x=8973,y=9198,z=0,markerX=8974,markerY=9198,markerTile=marker)
    if heat:
        assert result["heatChanges"] == {"chunks":2,"peak":4}
        probe.update(heatEnabled=True)
    if rooms:
        assert result["roomChanges"] == {"added":1,"removed":0,"updated":1}
        probe.update(roomCheck=True,room="library")
    if designed:
        # Use the precise UI-generated mod assets while keeping the observer outside the mod.
        assert result["roomChanges"] == {"added":2,"removed":1,"updated":1}
        assert json.loads((folder/"checks.json").read_bytes())["sha256"] == json.loads(
            (original/"checks.json").read_bytes())["sha256"]
        assert result["spawn"]==[9088,9088,0]
        probe.update(roomCheck=True,designed=True,room="outside",x=9088,y=9088,
                     markerX=9086,markerY=9070,markerTile="floors_interior_tilesandwood_01_45")
    (folder/"local/probe.json").write_text(json.dumps(probe),encoding="utf8")
    verify_source(d)
    args=["--reload"] if "--reload" in sys.argv else []
    code=subprocess.call([sys.executable,"-B",str(ROOT/"tests/playtest.py"),
                          "--mod",str(folder/"local"/d["id"]),"--timeout","165",*args],cwd=ROOT)
    verify_source(d)
    return code


if __name__=="__main__":
    sys.exit(main())
