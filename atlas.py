# SPDX-License-Identifier: MPL-2.0
"""Offline map atlas, subscription footprints and source annotations. Never execute mod code."""
from collections import defaultdict
from functools import lru_cache
from io import BytesIO
from pathlib import Path
import re
from zipfile import ZipFile

from PIL import Image

from vanilla import SOURCE, GAME
from editor_model import ensure

from mapper_paths import WORKSHOP
CELL=re.compile(r"^(\d+)_(\d+)\.lotheader$")
ID=re.compile(r"[A-Za-z0-9_. \-]{1,100}")


@lru_cache(maxsize=1)
def overview():
    with ZipFile(SOURCE/"pyramid.zip") as archive:
        meta=dict(x.split("=",1) for x in archive.read("pyramid.txt").decode().splitlines() if "=" in x)
        left,top,right,bottom=map(int,meta["bounds"].split())
        ensure((left,top)==(0,0) and (right,bottom)==tuple(map(int,meta["imageSize"].split())),
               "Unexpected world pyramid scale.")
        out=Image.new("RGBA",(right//16,bottom//16),"#132734")
        for name in archive.namelist():
            match=re.fullmatch(r"4/tile(\d+)x(\d+)\.png",name)
            if not match:
                continue
            with Image.open(BytesIO(archive.read(name))) as tile:
                out.paste(tile,(int(match[1])*256,int(match[2])*256))
        buf=BytesIO()
        out.save(buf,format="PNG")
        return buf.getvalue()


def _metadata(p):
    keys=defaultdict(list)
    for line in p.read_text(encoding="utf-8-sig",errors="replace").splitlines():
        k,eq,v=line.partition("=")
        if eq:
            keys[k.strip().lower()].append(v.strip())
    return keys


def _native_dirs(mod):
    for path in mod.iterdir():
        if path.is_dir() and (path.name=="common" or re.fullmatch(r"42(?:\.\d+)*",path.name)):
            yield path


@lru_cache(maxsize=1)
def inventory():
    mods, sources, coverage={}, {}, defaultdict(set)
    if WORKSHOP is not None and WORKSHOP.is_dir():
        for mod in WORKSHOP.glob("*/mods/*"):
            if not mod.is_dir() or not mod.resolve().is_relative_to(WORKSHOP):
                continue
            dirs=[d for d in _native_dirs(mod) if d.resolve().is_relative_to(mod.resolve())]
            manifests=[d/"mod.info" for d in dirs if (d/"mod.info").is_file()]
            if not manifests:
                continue
            for manifest in sorted(manifests):
                if not manifest.resolve().is_relative_to(mod.resolve()):
                    continue
                cfg=_metadata(manifest)
                if not cfg["id"] or not ID.fullmatch(cfg["id"][0]):
                    continue
                ident=cfg["id"][0]
                required=[id.strip() for v in cfg["require"] for id in v.split(",") if id.strip()]
                mods[ident]=dict(title=(cfg["name"] or [ident])[0],item=mod.parents[1].name,
                                 requires=required,tiledefs=cfg["tiledef"],packs=cfg["pack"])
                sources[ident]=mod
                for d in dirs:
                    for header in (d/"media/maps").glob("*/*.lotheader"):
                        m=CELL.fullmatch(header.name)
                        if m:
                            coverage[f"{int(m[1])},{int(m[2])}"].add(ident)
    cells=[]
    for file in SOURCE.glob("*.lotheader"):
        match=CELL.fullmatch(file.name)
        if match:
            cells.append([int(match[1]),int(match[2])])
    return dict(cells=cells,coverage={k:sorted(v) for k,v in coverage.items()},mods=mods),sources


def public_index():
    data=inventory()[0]
    return {**data,"loot":loot(),"workshopEnabled":WORKSHOP is not None and WORKSHOP.is_dir()}


def definitions(ident):
    data,paths=inventory()
    ensure(ident in paths,"This tile dependency is not installed for Build 42.")
    for spec in data["mods"][ident]["tiledefs"]:
        stem=spec.rsplit(" ",1)[0]
        if not ID.fullmatch(stem):
            continue
        for directory in _native_dirs(paths[ident]):
            path=directory/"media"/(stem+".tiles")
            if path.is_file() and path.resolve().is_relative_to(paths[ident].resolve()):
                yield path
                break


@lru_cache(maxsize=1)
def loot():
    """Show the game's named candidate lists. Rolls, forced items and runtime conditions vary."""
    source=(GAME/"media/lua/server/Items/Distributions.lua").read_text(encoding="utf8",errors="replace")
    result={}
    room=container=None
    for raw in source.splitlines():
        text=raw.partition("--")[0].expandtabs(4).rstrip()
        tag=re.match(r"^( +)(\w+)\s*=\s*\{",text)
        if tag and len(tag[1])==4:
            room=tag[2]
            container=None
        elif tag and len(tag[1])==8:
            container=tag[2]
        if room and container:
            for pool in re.findall(r'\bname\s*=\s*"([^"]+)"',text):
                group=result.setdefault(room,{}).setdefault(container,[])
                if pool not in group and len(group)<18:
                    group.append(pool)
    return result


def zone_overlay(origin,size):
    from reference_zones import overlay
    return overlay(SOURCE/"objects.lua", origin, size)
