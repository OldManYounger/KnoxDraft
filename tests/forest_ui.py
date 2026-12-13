# SPDX-License-Identifier: MPL-2.0
"""Exercise the real forest controls and build an isolated B42 stage."""
import json
import os
from pathlib import Path
import subprocess
import sys
from tempfile import mkdtemp
import threading
from uuid import uuid4
from zipfile import ZipFile

from PIL import Image, ImageChops

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0,str(ROOT))
from mapper import EditorServer
import vanilla


def main():
    parent = ROOT/"build/forest-tests"
    parent.mkdir(parents=True,exist_ok=True)
    assert parent.resolve().is_relative_to(ROOT/"build")
    root = Path(mkdtemp(prefix="run-",dir=parent)).resolve()
    print("Forest UI test directory",root,flush=True)
    before = vanilla.source_hashes([32,46],[1,1])
    original = vanilla.import_cells([32,46],[1,1])
    with EditorServer(0,root) as server:
        server.app.store.save(uuid4().hex,original)
        thread = threading.Thread(target=server.serve_forever,daemon=True)
        thread.start()
        try:
            env = dict(os.environ,MAPPER_FOREST_URL=server.url,MAPPER_FOREST_DIR=str(root))
            proc = subprocess.run(["node","tests/forest_browser.cjs"],cwd=ROOT,env=env,timeout=250)
            if proc.returncode:
                return proc.returncode
            job, = server.app.jobs.values()
            assert job["status"]=="done" and "launched" not in job
            stage = Path(job["path"]).resolve(strict=True)
            assert stage.parent == root/"build/editor"
            print("Stage",stage,flush=True)
            doc = json.loads((stage/"project.zmap").read_bytes())
            vanilla.verify_source(doc)
            for key in original.keys()-{"layers"}:
                assert original[key]==doc[key],key
            counts={}
            name="maps/biomemap_32_46.png"
            with Image.open(vanilla.SOURCE/name) as source:
                expected=source.convert("RGB")
            for layer in doc["layers"].keys()|original["layers"].keys():
                a,b=original["layers"].get(layer,{}),doc["layers"].get(layer,{})
                if a==b:
                    continue
                assert layer in ("0_FloorOverlay","0_Vegetation")
                assert a.items()<=b.items(),"Add mode overwrote existing tiles"
                for p in b.keys()-a.keys():
                    x,y=map(int,p.split(","))
                    assert 112<=x<136 and 128<=y<152 and [x,y,0]!=doc["spawn"]
                    _,green,blue=expected.getpixel((x,y))
                    expected.putpixel((x,y),(64,green,blue))
                    group=b[p].rsplit("_",1)[0]
                    counts[group]=counts.get(group,0)+1
            assert sum(counts.values())>=45 and len(counts)>=4,counts
            assert any(t.startswith("e_") for t in counts) and "blends_grassoverlays_01" in counts
            summary=json.loads((stage/"checks.json").read_bytes())["summary"]
            assert summary["foliageSquares"]==sum(counts.values())
            with Image.open(stage/"local"/doc["id"]/"common/media/maps"/summary["map"]/name) as saved:
                assert ImageChops.difference(expected,saved.convert("RGB")).getbbox() is None
            with ZipFile(stage/"local.zip") as local, ZipFile(stage/"Workshop.zip") as workshop:
                files=[name for name in local.namelist() if not name.endswith("/")]
                for name in files:
                    assert local.read(name)==workshop.read(doc["id"]+"/Contents/mods/"+name)
            result=json.loads((root/"browser.json").read_bytes())
            result.update(stage=str(stage),checkedSourceFiles=len(before),counts=counts,matchingFiles=len(files))
        finally:
            server.shutdown()
            thread.join()
            assert before==vanilla.source_hashes([32,46],[1,1]),"Vanilla files changed"
    (root/"verification.json").write_text(json.dumps(result,indent=2),encoding="utf-8")
    print("PASS browser export",result)
    return 0


if __name__=="__main__":
    sys.exit(main())
