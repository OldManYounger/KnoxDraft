# SPDX-License-Identifier: MPL-2.0
"""Offline map atlas, subscription footprints and source annotations. Never execute mod code."""
from collections import defaultdict
from functools import lru_cache
from io import BytesIO
import os
from pathlib import Path
import re
import stat
from zipfile import ZipFile

from PIL import Image

from vanilla import SOURCE, GAME
from editor_assets import MAX_DEFINITION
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
            with Image.open(BytesIO(archive.read(name)), formats=["PNG"]) as tile:
                out.paste(tile,(int(match[1])*256,int(match[2])*256))
        buf=BytesIO()
        out.save(buf,format="PNG")
        return buf.getvalue()


MAX_MANIFEST = 128 * 1024


def _plain(path, *, folder=False):
    """Inspect one child of a trusted directory without following links or junctions."""
    try:
        info = path.lstat()
    except OSError:
        return False
    return (not getattr(info, "st_file_attributes", 0) & stat.FILE_ATTRIBUTE_REPARSE_POINT
            and (stat.S_ISDIR(info.st_mode) if folder else stat.S_ISREG(info.st_mode)))


def _children(parent, *, folder=True, limit=4096):
    if not _plain(parent, folder=True):
        return
    with os.scandir(parent) as entries:
        for i, entry in enumerate(entries):
            ensure(i < limit, "Workshop directory exceeds the scan limit.")
            path = Path(entry.path)
            if _plain(path, folder=folder):
                yield path


def _metadata(p):
    keys=defaultdict(list)
    with p.open("rb") as stream:
        raw = stream.read(MAX_MANIFEST+1)
    ensure(len(raw) <= MAX_MANIFEST, "Workshop manifest exceeds 128 KiB.")
    for line in raw.decode("utf-8-sig",errors="replace").splitlines():
        k,eq,v=line.partition("=")
        k=k.strip().lower()
        if eq and k in {"name","id","require","tiledef","pack"}:
            ensure(len(v)<=2048 and len(keys[k])<256, "Excessive Workshop metadata.")
            keys[k].append(v.strip())
    return keys


def _native_dirs(mod):
    for path in _children(mod):
        if path.name=="common" or re.fullmatch(r"42(?:\.\d+)*",path.name):
            yield path


def _read_mod(mod):
    directories = sorted(_native_dirs(mod))
    ensure(len(directories)<=128, "Too many versions of a Workshop mod.")
    providers = {}
    for directory in directories:
        manifest = directory/"mod.info"
        if not _plain(manifest):
            continue
        cfg = _metadata(manifest)
        ensure(len(cfg["id"]) == 1 and ID.fullmatch(cfg["id"][0])
               and cfg["id"][0].strip(" .")==cfg["id"][0], "Invalid Workshop mod ID.")
        ident = cfg["id"][0]
        # B42 prefixes some required mod IDs with a single backslash.
        required = [s.strip().removeprefix("\\") for v in cfg["require"] for s in v.split(",") if s.strip()]
        ensure(len(required)<=100 and all(ID.fullmatch(s) for s in required), "Invalid mod requirements.")
        # Versions under the same provider may repeat a mod ID.
        providers[ident] = dict(title=(cfg["name"] or [ident])[0],item=mod.parents[1].name,
                                requires=required,tiledefs=cfg["tiledef"],packs=cfg["pack"])
    footprint = set()
    if providers:
        for directory in directories:
            media = directory/"media"
            if not _plain(media, folder=True):
                continue
            for group in _children(media/"maps"):
                for file in _children(group, folder=False, limit=65536):
                    if match := CELL.fullmatch(file.name):
                        footprint.add(f"{int(match[1])},{int(match[2])}")
                        ensure(len(footprint)<=16384, "Excessive Workshop map coverage.")
    return providers, footprint


@lru_cache(maxsize=1)
def inventory():
    mods, sources, coverage={}, {}, defaultdict(set)
    duplicates = defaultdict(set)
    skipped = 0
    if WORKSHOP is not None and WORKSHOP.is_dir():
        try:
            seen = references = 0
            for item in _children(WORKSHOP, limit=16384):
                if not re.fullmatch("[0-9]{1,20}",item.name):
                    continue
                for mod in _children(item/"mods"):
                    seen += 1
                    ensure(seen<=16384, "Workshop exceeds the provider limit.")
                    try:
                        providers, footprint = _read_mod(mod)
                    except (OSError, ValueError):
                        skipped += 1
                        continue
                    references += len(footprint)*len(providers)
                    ensure(references<=250000 and len(mods)+len(providers)<=16384,
                           "Workshop exceeds the map index limit.")
                    for ident, info in providers.items():
                        for key in footprint:
                            coverage[key].add(ident)
                        if ident in mods:
                            duplicates[ident].add(mods.pop(ident)["item"])
                            sources.pop(ident)
                        if ident in duplicates:
                            duplicates[ident].add(info["item"])
                        else:
                            mods[ident] = info
                            sources[ident] = mod
        except (OSError, ValueError):
            # An incomplete inventory cannot establish uniqueness. Leave vanilla tools usable.
            skipped += 1
            mods, sources, coverage = {}, {}, {}
    cells=[]
    for file in SOURCE.glob("*.lotheader"):
        match=CELL.fullmatch(file.name)
        if match:
            cells.append([int(match[1]),int(match[2])])
    return dict(cells=cells,coverage={k:sorted(v) for k,v in coverage.items()},mods=mods,
                duplicates={k: sorted(v) for k,v in duplicates.items()}, skipped=skipped),sources


def public_index():
    data=inventory()[0]
    return {**data,"loot":loot(),"workshopEnabled":WORKSHOP is not None and WORKSHOP.is_dir()}


def definitions(ident):
    from editor_model import BAD_NAMES
    data,paths=inventory()
    ensure(isinstance(ident,str) and ID.fullmatch(ident), "Invalid Workshop provider.")
    ensure(ident not in data["duplicates"], "Ambiguous Workshop provider. Keep one mod with this ID.")
    ensure(ident in paths,"This tile dependency is not installed for Build 42.")
    root = paths[ident]
    ensure(WORKSHOP and root.is_relative_to(WORKSHOP) and root.resolve()==root, "Moved Workshop provider.")
    directories = list(_native_dirs(root))
    total = 0
    for spec in data["mods"][ident]["tiledefs"]:
        stem=spec.rsplit(" ",1)[0]
        ensure(ID.fullmatch(stem) and stem.strip(" .")==stem and not BAD_NAMES.fullmatch(stem),
               "Invalid Workshop tile definition name.")
        for directory in directories:
            media = directory/"media"
            path = media/(stem+".tiles")
            if _plain(media, folder=True) and _plain(path):
                size = path.stat().st_size
                total += size
                ensure(size<=MAX_DEFINITION and total<=128*1024*1024,"Oversized Workshop tile definitions.")
                yield path
                break
        else:
            raise ValueError(f"Missing or redirected tile definition for {ident}.")


def copy_definitions(dependencies, folder):
    """Limit local copies and validate the staged bytes before handing them to WorldEd."""
    from editor_assets import _definitions
    total = 0
    for ident in dependencies:
        for file in definitions(ident):
            target = folder/file.name
            ensure(not target.exists(), "Duplicate tile definition file "+file.name)
            with file.open("rb") as stream:
                raw = stream.read(MAX_DEFINITION+1)
            total += len(raw)
            ensure(len(raw)<=MAX_DEFINITION and total<=128*1024*1024, "Oversized Workshop tile definitions.")
            with target.open("xb") as out:
                out.write(raw)
            for _ in _definitions(target):
                pass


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
