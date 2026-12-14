# SPDX-License-Identifier: MPL-2.0
"""User-defined brushes live next to local projects, independent of map exports."""
import json
import os
import re
import tempfile
from pathlib import Path
from uuid import uuid4

from editor_model import FOREST_BIOMES, ensure


def validate(settings):
    numeric = {"size":(1,101),"density":(0,100),"feather":(0,100),"clustering":(0,100),
               "spacing":(0,5),"seed":(0,4294967295)}
    flags = {"protectZones","naturalOnly","shuffle"}
    # Existing fixed-tile recipes load without a migration or disk rewrite.
    optional = {"eraseScope","generation","biome","jumbo"}
    ensure(isinstance(settings,dict) and
           settings.keys()-optional==numeric.keys()|flags|{"weights","excluded","mode","shape"},
           "Unrecognized brush fields.")
    generation=settings.get("generation","fixed")
    ensure(generation in ("fixed","procedural"),"Unknown forest generation mode.")
    if "biome" in settings or generation=="procedural":
        red=settings.get("biome")
        ensure(type(red) is int and red in FOREST_BIOMES,"Invalid forest brush biome.")
    if "jumbo" in settings or generation=="procedural":
        numeric["jumbo"]=(0,100)
    for name,(low,high) in numeric.items():
        n=settings.get(name)
        ensure(type(n) is int and low<=n<=high,"Invalid brush "+name+".")
    scope=settings.get("eraseScope","all")
    ensure(all(type(settings[k]) is bool for k in flags) and
           scope in ("all","trees","cover","mix","procedural") and
           (generation=="fixed" or scope!="mix") and
           settings["mode"] in ("add","replace","erase") and settings["shape"] in ("circle","square"),
           "Invalid brush controls.")
    weights=settings["weights"]
    ensure(isinstance(weights,dict) and 1<=len(weights)<=64 and
           all(re.fullmatch("[A-Za-z][a-zA-Z0-9_]{0,47}",k) and type(v) is int and 0<=v<=100
               for k,v in weights.items()),"Invalid brush mix.")
    tiles=settings["excluded"]
    ensure(isinstance(tiles,list) and len(tiles)<=2048 and all(
        isinstance(tile,str) and re.fullmatch("[a-zA-Z0-9_]{1,116}_[0-9]{1,5}",tile)
        for tile in tiles) and len(set(tiles))==len(tiles),"Invalid brush variants.")


def _name(text):
    ensure(isinstance(text,str) and 1<=len(text.strip())<=48 and
           not re.search(r"[\x00-\x1f]",text),"Use 1–48 characters for a brush name.")
    return text.strip()


def brushes(store, change=None):
    """Serialize individual upserts with saves so separate windows keep one another's presets."""
    with store.lock:
        store._check_folder()
        path = store.folder/"forest-brushes.json"
        ensure(not path.is_symlink() and path.resolve()==path,"Invalid brush storage path.")
        items={}
        if path.exists():
            ensure(path.stat().st_size<=8*1024*1024,"Brush collection is too large.")
            items=json.loads(path.read_text(encoding="utf-8"))
            ensure(isinstance(items,dict) and len(items)<=100,"Invalid brush collection.")
            for uid,record in items.items():
                ensure(re.fullmatch("[0-9a-f]{32}",uid) and isinstance(record,dict) and
                       set(record)=={"name","settings"},"Invalid saved brush.")
                _name(record["name"])
                validate(record["settings"])
        if change is None:
            return {"items":items}
        ensure(isinstance(change,dict),"Invalid brush update.")
        uid=change.get("id")
        if uid is not None:
            ensure(isinstance(uid,str) and uid in items,"Brush no longer exists. Reopen the brush list.")
        if change.get("remove") is True:
            ensure(uid and set(change)=={"id","remove"},"Select a saved brush to remove.")
            del items[uid]
        else:
            ensure(set(change) in ({"name","settings"},{"id","name","settings"}),"Invalid brush update.")
            name=_name(change["name"])
            validate(change["settings"])
            ensure(uid or len(items)<100,"Remove a saved brush before adding another (100 maximum).")
            ensure(all(key==uid or value["name"].casefold()!=name.casefold()
                       for key,value in items.items()),"A brush with that name already exists.")
            uid=uid or uuid4().hex
            items[uid]={"name":name,"settings":change["settings"]}
        payload=json.dumps(items,ensure_ascii=False,separators=(",",":")).encode()
        ensure(len(payload)<=8*1024*1024,"Brush collection is too large.")
        tmp=tempfile.NamedTemporaryFile(dir=store.folder,delete=False)
        try:
            with tmp:
                tmp.write(payload)
                tmp.flush()
                os.fsync(tmp.fileno())
            os.replace(tmp.name,path)
        finally:
            Path(tmp.name).unlink(missing_ok=True)
        return {"id":uid,"items":items}
