# SPDX-License-Identifier: MPL-2.0
"""Per-working-folder libraries, storage review and opt-in cleanup."""
from contextlib import contextmanager
from hashlib import sha256
import json
import os
from pathlib import Path
import re
import secrets
import stat
import sys
import tempfile
import threading
import time

from editor_model import (COORD, FOREST_BIOMES, KEY, LAYERS, TREE_MARKERS,
                          ensure, text, valid_tile)


MIB = 1024 * 1024
LIMITS = {"favorites": 8*MIB, "recent": 32*1024, "tags": 8*MIB, "prefabs": 32*MIB, "migrated": 128}
FLAGS = ("browser", "desktop")
PLAN_LAYERS = set(LAYERS) | {f"Stack{i:02}" for i in range(1,33)}
RETENTION = 30 * 86400
MARKER = ".knoxdraft-generated.json"


def _integer(value, low, high):
    return type(value) is int and low <= value <= high


def _label(value, limit):
    return isinstance(value, str) and 0 < len(value) <= limit and value.strip() and not re.search(
        r"[\x00-\x1f\ud800-\udfff]", value)


def _plan(plan):
    fields = {"name", "version", "width", "height", "layers", "rooms", "voids"}
    ensure(isinstance(plan, dict) and fields <= plan.keys() <= fields|{"proceduralTrees","roomGroups"} and
           _integer(plan["version"],1,1) and _label(plan["name"],60), "Invalid saved prefab.")
    w,h = plan["width"], plan["height"]
    ensure(_integer(w,1,128) and _integer(h,1,128) and isinstance(plan["layers"],dict)
           and isinstance(plan["rooms"], list) and len(plan["rooms"]) <= 512, "Invalid prefab size.")
    if "roomGroups" in plan:
        labels, count = plan["roomGroups"], len(plan["rooms"])
        ensure(isinstance(labels, list) and len(labels) == count and
               all(_integer(label, 0, count) for label in labels), "Invalid prefab building groups.")

    def coordinate(key):
        match = COORD.fullmatch(key)
        return match and int(match[1]) < w and int(match[2]) < h

    count = 0
    for key,grid in plan["layers"].items():
        z, _, layer = key.partition("_")
        ensure(re.fullmatch(r"0|-?[1-9][0-9]?", z) and -32 <= int(z) <= 31 and layer in PLAN_LAYERS and
               isinstance(grid,dict), "Invalid prefab layer.")
        count += len(grid)
        ensure(count <= 100000 and all(coordinate(k) and valid_tile(v) for k,v in grid.items()),
               "Invalid prefab tiles.")
    ensure(count > 0, "Empty prefab.")
    holes, trees = plan["voids"], plan.get("proceduralTrees", {})
    ensure(isinstance(holes,dict) and all(coordinate(k) and _integer(v,1,1)
           and k not in plan["layers"].get("0_Floor",{}) for k,v in holes.items()), "Invalid floor openings.")
    ensure(isinstance(trees,dict) and all(type(v) is int and v in FOREST_BIOMES and
           plan["layers"].get("0_Vegetation",{}).get(k) in TREE_MARKERS for k,v in trees.items()),
           "Invalid tree markers.")
    for r in plan["rooms"]:
        ensure(isinstance(r,dict) and set(r)=={"x","y","z","w","h","name"} and
               _integer(r["z"],-32,31) and _integer(r["x"],0,w-1) and _integer(r["y"],0,h-1)
               and _integer(r["w"],1,w-r["x"]) and _integer(r["h"],1,h-r["y"]), "Invalid prefab room.")
        text(r["name"],r"[A-Za-z0-9_-][A-Za-z0-9_ -]{0,79}", "prefab room name")


def _validate(key, value):
    if key == "tags":
        ensure(isinstance(value,dict) and len(value) <= 65536, "Invalid tag collection.")
        for tile, labels in value.items():
            ensure(valid_tile(tile) and isinstance(labels,list) and 1 <= len(labels) <= 16 and
                   all(_label(s,40) and "," not in s and not s.startswith("#") for s in labels),
                   "Invalid tile tags.")
    elif key == "prefabs":
        ensure(isinstance(value,list) and len(value) <= 2000, "Use at most 2,000 saved prefabs.")
        for plan in value:
            _plan(plan)
    elif key == "migrated":
        ensure(isinstance(value,list) and len(value)<=2 and all(s in FLAGS for s in value),
               "Invalid migration history.")
    else:
        ensure(isinstance(value,list) and len(value) <= (48 if key == "recent" else 65536)
               and all(map(valid_tile,value)) and len(set(value)) == len(value), "Invalid tile list.")


def _encode(value, *, sort_keys=False):
    return json.dumps(value, ensure_ascii=False, allow_nan=False, sort_keys=sort_keys,
                      separators=(",",":")).encode()


def _payload(key, value):
    _validate(key, value)
    data = _encode(value)
    ensure(len(data)<=LIMITS[key], f"The saved {key} collection is too large. Download a backup and remove older items.")
    return data


def _merge(key, saved, legacy):
    if key == "tags":
        result = saved.copy()
        for tile, labels in legacy.items():
            names = {}
            for name in saved.get(tile,[]) + labels:
                names.setdefault(name.lower(),name)
            result[tile] = list(names.values())
        return result
    if key == "prefabs":
        def identity(plan):
            return sha256(_encode(plan,sort_keys=True)).digest()
        known = {identity(p) for p in saved}
        return saved + [p for p in legacy if identity(p) not in known]
    combined = list(dict.fromkeys(saved + legacy))
    return combined[:48] if key == "recent" else combined


def _direct(path):
    ensure(path.resolve()==path and not path.is_symlink() and not path.is_junction(), "Unexpected storage location.")
    return path


def _atomic(path, data):
    with tempfile.NamedTemporaryFile(dir=path.parent, delete=False) as stream:
        tmp = Path(stream.name)
        try:
            stream.write(data)
            stream.flush()
            os.fsync(stream.fileno())
        except Exception:
            stream.close()
            tmp.unlink(missing_ok=True)
            raise
    try:
        os.replace(tmp, _direct(path))
    finally:
        tmp.unlink(missing_ok=True)


@contextmanager
def _exclusive(folder):
    """Coordinate updates between desktop and browser processes using this working folder."""
    _direct(folder).mkdir(exist_ok=True)
    with _direct(folder/".lock").open("a+b") as lock:
        try:
            if os.name == "nt":
                import msvcrt
                lock.seek(0)
                msvcrt.locking(lock.fileno(), msvcrt.LK_NBLCK, 1)
            else:
                import fcntl
                fcntl.flock(lock, fcntl.LOCK_EX|fcntl.LOCK_NB)
        except OSError as exc:
            raise ValueError("Another editor is updating the library. Try again.") from exc
        yield


class Storage:
    def __init__(self, root, jobs):
        self.root = Path(root).absolute()
        self.library = self.root/"projects/preferences"
        self.jobs = jobs
        self.lock = threading.Lock()
        self.review_lock = threading.Lock()
        self.reviews = {}

    def _read(self, key):
        path = _direct(self.library/(key+".json"))
        if not path.exists():
            return ({} if key=="tags" else []), ""
        _safe_stat(path.lstat())
        with path.open("rb") as f:
            data = f.read(LIMITS[key]+1)
        ensure(len(data)<=LIMITS[key], "Library file too large.")
        value = json.loads(data)
        _validate(key,value)
        return value, sha256(data).hexdigest()

    def preferences(self):
        # Prefabs can be large. Don't read or parse them until the library is opened.
        result = {"versions": {}, "unavailable": []}
        with self.lock:
            for key in ("favorites","recent","tags","migrated"):
                try:
                    result[key], result["versions"][key] = self._read(key)
                except (OSError,ValueError,RecursionError):
                    result[key] = {} if key=="tags" else []
                    result["unavailable"].append(key)
        return result

    def prefabs(self):
        with self.lock:
            plans, version = self._read("prefabs")
        return {"prefabs":plans, "version":version}

    def save(self, data):
        ensure(isinstance(data,dict), "Invalid library update.")
        with self.lock, _exclusive(self.library):
            if set(data)=={"migrate","source"}:
                return self._migrate(data["migrate"], data["source"])
            ensure(set(data)=={"key","value","version"} and isinstance(data["key"],str)
                   and data["key"] in LIMITS and data["key"]!="migrated", "Unknown library update.")
            key = data["key"]
            current,version = self._read(key)
            value = data["value"]
            if key=="recent" and data["version"]!=version:
                _validate(key,value)
                value = _merge(key,value[:1],current+value)
            else:
                ensure(data["version"]==version, "This library changed in another window. Reload before saving.")
            encoded = _payload(key,value)
            _atomic(self.library/(key+".json"), encoded)
            return {"version":sha256(encoded).hexdigest()}

    def _migrate(self, old, source):
        # Validate the entire import first. A failed write can be retried without
        # duplicating plans. Keep a separate marker for each legacy browser origin.
        ensure(source in FLAGS and isinstance(old,dict) and old.keys()<=LIMITS.keys()-{"migrated"},
               "Unknown browser library.")
        migrated,_ = self._read("migrated")
        if source in migrated:
            return {"imported":False}
        writes = {}
        for key,value in old.items():
            _payload(key,value)
            current,_ = self._read(key)
            writes[key] = _payload(key,_merge(key,current,value))
        writes["migrated"] = _payload("migrated",migrated+[source])
        for key,content in writes.items():
            _atomic(self.library/(key+".json"), content)
        return {"imported":bool(old)}

    def mark_export(self, key):
        """Older copies and manually assembled directories never qualify for automatic cleanup."""
        if isinstance(key,str) and KEY.fullmatch(key):
            self._mark(self.root/"build/editor"/key, "exports", os.getpid())

    def mark_play(self, launched):
        try:
            profile = Path(launched["path"])
            if profile.parent == self.root/"test-environment" and _profile(profile.name):
                self._mark(profile, "profiles", launched["pid"])
        except (KeyError,TypeError,ValueError):
            return

    @staticmethod
    def _mark(folder, kind, pid):
        # Only our initial generated files go on the list. In particular, game
        # saves, screenshots and other data added after launch never go on it.
        try:
            entries = _walk(_direct(folder), [12000])
            if kind == "exports":
                ensure({"checks.json","project.zmap","local.zip","Workshop.zip"} <= entries.keys(),
                       "Incomplete export.")
            else:
                ensure("mods/default.txt" in entries and "launcher.log" in entries, "Missing profile.")
            digest = _fingerprint(_generated(kind, entries))
            marker = {"version":1, "kind":kind, "pid":pid, "owner":os.getpid(), "digest":digest}
            # Compilation logs are closed by this point. Protect a later log
            # someone adds to an export that originally had no compiler output.
            if kind=="exports":
                marker["log"] = entries.get("world.log")
            with (folder/MARKER).open("xb") as f:
                f.write(_encode(marker))
        except (OSError,ValueError):
            # Failure only rules this output out of the cleanup utility.
            return

    def _review(self):
        rows = {name:{"bytes":0, "available":0, "items":0, "partial":False} for name in
                ("projects","library","cache","exports","profiles","logs","desktop")}
        groups = {name:[] for name in ("cache","exports","profiles","logs")}
        budget = [60000]

        def record(name, entries, base, selected=None):
            rows[name]["bytes"] += sum(data[0] for data in entries.values())
            if selected:
                rows[name]["available"] += sum(data[0] for data in selected.values())
                rows[name]["items"] += 1
                groups[name].append((base, selected))

        def folder(path, names):
            try:
                _direct(path)
                if path.exists():
                    with os.scandir(path) as listing:
                        for e in listing:
                            budget[0] -= 1
                            ensure(budget[0]>=0, "Storage scan limit reached.")
                            _safe_stat(e.stat(follow_symlinks=False))
                            yield Path(e.path)
            except (OSError,ValueError):
                for name in names:
                    rows[name]["partial"] = True

        cutoff = time.time_ns()-RETENTION*10**9
        for leaf, names in (("projects",("projects","library")), ("build/asset-cache-v1",("cache",)),
                            ("build/editor",("exports","logs")), ("test-environment",("profiles","logs")),
                            ("build/desktop/Edge",("desktop",))):
            for entry in folder(self.root/leaf, names):
                try:
                    name = names[0]
                    if name=="projects" and entry.name in ("preferences","forest-brushes.json"):
                        name = "library"
                    if name=="profiles" and not _profile(entry.name):
                        continue
                    if name=="exports" and not KEY.fullmatch(entry.name):
                        continue
                    if entry.is_file():
                        data = _safe_stat(entry.lstat())
                        item = {entry.name:data}
                        # Only content-addressed previews. Avoid the current day's active images.
                        stale = (name=="cache" and re.fullmatch(r"[0-9a-f]{64}\.png",entry.name)
                                 and data[1] < time.time_ns()-86400*10**9)
                        record(name,item,entry.parent,item if stale else None)
                        continue
                    entries = _walk(entry, budget)
                    if name not in ("exports","profiles"):
                        record(name,entries,entry)
                        continue
                    logfile = "world.log" if name=="exports" else "launcher.log"
                    log = {logfile:entries[logfile]} if logfile in entries else {}
                    eligible = (entry.name not in self.jobs and MARKER in entries and
                                all(d[1]<cutoff for d in entries.values()) and
                                _eligible(entry, name, entries))
                    record("logs",log,entry,log if eligible else None)
                    selected = _generated(name,entries) if eligible else {}
                    if selected:
                        selected[MARKER] = entries[MARKER]
                        selected.update(log)
                    record(name,entries,entry,selected)
                except (OSError,ValueError):
                    for name in names:
                        rows[name]["partial"] = True
        return rows,groups

    def report(self):
        with self.review_lock:
            rows, groups = self._review()
            self.reviews.clear()
            for kind, candidates in groups.items():
                if candidates:
                    token = secrets.token_urlsafe(24)
                    rows[kind]["ticket"] = token
                    self.reviews[token] = (kind, _summary(candidates), time.monotonic()+300)
            return {"categories":rows, "days":RETENTION//86400,
                    "diagnostics":{"application":"KnoxDraft 0.8","platform":sys.platform,
                                   "python":".".join(map(str,sys.version_info[:3]))}}

    def action(self, data):
        ensure(isinstance(data,dict),"Invalid storage request.")
        if data == {"action":"open"}:
            projects = _direct(self.root/"projects")
            ensure(os.name=="nt" and projects.is_dir(), "Projects folder unavailable.")
            os.startfile(projects, "open")
            return {"opened":True}
        ensure(set(data)=={"action","ticket"} and data["action"]=="clean" and
               isinstance(data["ticket"],str), "Choose a storage category.")
        with self.review_lock:
            review = self.reviews.pop(data["ticket"],None)
            ensure(review and time.monotonic()<review[2], "Refresh the storage review and try again.")
            kind, expected, _ = review
            _, groups = self._review()
            candidates = groups[kind]
            ensure(expected==_summary(candidates), "Storage changed. Review the sizes again before clearing.")
            for path, selected in candidates:
                _discard(path,selected)
            self.reviews.clear()
            return {"cleared":kind}


def _profile(name):
    return bool(re.fullmatch(r"editor-[a-z0-9_]{8}",name))


def _safe_stat(st):
    ensure(not getattr(st,"st_file_attributes",0) & stat.FILE_ATTRIBUTE_REPARSE_POINT and
           (stat.S_ISDIR(st.st_mode) or (stat.S_ISREG(st.st_mode) and st.st_nlink<=1)),
           "Unexpected storage link.")
    return st.st_size, st.st_mtime_ns


def _walk(base, budget):
    files = {}

    def visit(folder, depth):
        ensure(depth<=24, "Storage nesting limit reached.")
        with os.scandir(folder) as children:
            for child in children:
                budget[0] -= 1
                ensure(budget[0]>=0, "Storage scan limit reached.")
                entry = child.stat(follow_symlinks=False)
                data = _safe_stat(entry)
                path = Path(child.path)
                if stat.S_ISDIR(entry.st_mode):
                    visit(path,depth+1)
                else:
                    files[path.relative_to(base).as_posix()] = data
    visit(_direct(base),0)
    return files


def _generated(kind, entries):
    if kind=="profiles":
        return {k:v for k,v in entries.items() if k.startswith("mods/")}
    return {k:v for k,v in entries.items() if k not in ("world.log",MARKER)}


def _fingerprint(entries):
    return sha256(_encode(sorted(entries.items()))).hexdigest()


def _summary(candidates):
    return sha256(_encode(sorted((str(base),_fingerprint(items)) for base,items in candidates))).hexdigest()


def _running(pid):
    """Query only the specific creator process. Unknown status protects the folder."""
    if not _integer(pid,1,2**32-1):
        return True
    if os.name == "nt":
        import ctypes
        from ctypes import wintypes
        kernel = ctypes.WinDLL("kernel32",use_last_error=True)
        kernel.OpenProcess.restype = wintypes.HANDLE
        kernel.OpenProcess.argtypes = (wintypes.DWORD,wintypes.BOOL,wintypes.DWORD)
        handle = kernel.OpenProcess(0x1000,False,pid)  # PROCESS_QUERY_LIMITED_INFORMATION
        if not handle:
            return ctypes.get_last_error()!=87  # Only ERROR_INVALID_PARAMETER indicates a retired PID.
        kernel.CloseHandle(wintypes.HANDLE(handle))
        return True
    try:
        os.kill(pid,0)
    except ProcessLookupError:
        return False
    return True


def _eligible(folder, kind, entries):
    try:
        if entries[MARKER][0] > 512:
            return False
        if kind=="profiles" and any(k.split("/")[0].lower() in ("saves","screenshots") for k in entries):
            return False
        marker = _direct(folder/MARKER)
        _safe_stat(marker.lstat())
        with marker.open("rb") as f:
            mark = json.loads(f.read(513))
        if not isinstance(mark,dict) or mark.get("version")!=1 or mark.get("kind")!=kind:
            return False
        if kind=="exports" and "world.log" in entries and mark.get("log")!=list(entries["world.log"]):
            return False
        return (mark.get("digest")==_fingerprint(_generated(kind,entries)) and
                not _running(mark.get("owner")) and not _running(mark.get("pid")))
    except (ValueError,OSError,OverflowError):
        return False


def _discard(folder, selected):
    # File-by-file revalidation. Never recursively delete a generated folder
    # or accept a client path. Even a new sibling inside it is preserved.
    parents = set()
    for name,data in sorted(selected.items(),key=lambda row:row[0]==MARKER):
        path = _direct(folder/name)
        ensure(path!=folder and path.is_relative_to(folder), "Unexpected cleanup target.")
        st = path.lstat()
        ensure(stat.S_ISREG(st.st_mode) and _safe_stat(st)==data, "A file changed during cleanup.")
        path.unlink()
        parent = path.parent
        while parent!=folder:
            parents.add(parent)
            parent = parent.parent
    for parent in sorted(parents,key=lambda p:len(p.parts),reverse=True):
        try:
            _direct(parent).rmdir()
        except OSError:
            pass
    if MARKER in selected:
        try:
            _direct(folder).rmdir()
        except OSError:
            pass
