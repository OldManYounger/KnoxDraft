# SPDX-License-Identifier: MPL-2.0
"""Run a fresh isolated B42 client and optionally continue its save without debug.

Tests never look up the player's game profile automatically. For unattended runs,
set ZM_TEST_OPTIONS_INI to the full path of an options.ini containing the user's
previously recorded terms version. Otherwise respond to any game prompt manually.
"""
from __future__ import annotations

import argparse
from collections import Counter
from contextlib import contextmanager
import ctypes as ct
from ctypes import wintypes as win
from datetime import datetime
from hashlib import sha256
import json
import os
from pathlib import Path
import re
import shutil
import subprocess
import tempfile
import time

from _paths import ROOT
from mapper_config import LUA_DIR
from mapper_paths import GAME

PROBES = LUA_DIR / "tests"

PROBE = "ZMPlaytest"
KEYS = "x y z markerX markerY doorX doorY furnitureX furnitureY vehicleX vehicleY".split()


def heat_map_order(order):
    """Permit linked submaps while keeping every map relative to the maps root."""
    maps = order.split(";") if isinstance(order, str) else order
    if not maps or any(not re.fullmatch(r"[\w .,'()/-]+", name) or
                       any(part in {"", ".", ".."} for part in name.split("/")) for name in maps):
        raise ValueError("Invalid heat probe map order")
    return ";".join(maps)


def stage_heat(cache, mod, area, seed, replay_key, heat_auto, neighbor=None, zone_probe=False):
    """Observe actual game population in a clean profile without modifying the build."""
    x, y, w, h = area
    if min(x, y) < 0 or min(w, h) <= 0 or any(n % 8 for n in area):
        raise ValueError("Use an absolute X Y W H rectangle aligned to 8-tile chunks")
    base = "Muldraugh, KY"
    mods = cache / "mods"
    lua = mods / PROBE / "42/media/lua/client"
    lua.mkdir(parents=True)
    (mods / PROBE / "common").mkdir()
    enabled = [PROBE]
    cfg = dict(x=x+w//2, y=y+h//2, z=0, heatX=x, heatY=y, heatW=w, heatH=h,
               heatSeed=str(seed), map=base, heatMap=base)
    for item in (mod, neighbor):
        if not item:
            continue
        item = item.resolve(strict=True)
        if not item.is_relative_to(ROOT) or not (item / "42/mod.info").is_file():
            raise ValueError("Expected a project-local mod root")
        info = json.loads((item.parent.parent / "checks.json").read_bytes())["summary"]
        name = info["id"]
        if not re.fullmatch(r"[\w.-]+", name) or name != item.name or name in enabled or name in (".", ".."):
            raise ValueError("Invalid heat test mod name")
        if "id" not in cfg:
            maps = info.get("mapOrder", [info["map"], base])
            cfg.update(id=name, map=info["map"], heatMap="DEFAULT" if heat_auto else heat_map_order(maps))
        enabled.insert(0, name)
        shutil.copytree(item, mods / name)
    if zone_probe == "basements":
        cfg["basementProbe"] = True
        # The center of the observation area is the new stair shaft.
        if cfg.get("id") == "KD_Retrofit":
            cfg["x"] -= 1
    elif zone_probe == "roofs":
        cfg["roofProbe"] = True
    elif zone_probe in ("irvington", "irvington_split"):
        cfg["irvingtonProbe"] = "split" if zone_probe == "irvington_split" else True
    elif zone_probe == "forest":
        cfg["forestProbe"] = "edited" if mod else "original"
    elif zone_probe in ("vehicles","mix"):
        cfg["vehicleProbe"] = ("mix" if zone_probe=="mix" else "edited") if mod else "original"
    elif zone_probe:
        cfg["zoneProbe"] = "edited" if mod else "original"
    elif neighbor and mod:
        cfg["heatNeighbor"] = True
    dependency = "require=" + ",".join(enabled[:-1]) + "\n" if len(enabled) > 1 else ""
    if replay_key:
        cfg["replayKey"] = replay_key
    (mods / PROBE / "42/mod.info").write_text(f"name=Map population observer\nid={PROBE}\n{dependency}")
    (mods / "default.txt").write_text("VERSION = 1,\nmods\n{\n" +
        "".join(f"    mod = {name},\n" for name in enabled) + "}\nmaps\n{\n}\n")
    (mods / "reset-mods-42_00.txt").write_text("Fresh Build 42 profile\n")
    literal = ", ".join(f"{k}={json.dumps(v, ensure_ascii=False)}" for k, v in cfg.items())
    source = (PROBES / "playtest.lua").read_text(encoding="utf-8")
    if cfg.get("basementProbe"):
        source = (PROBES / "basement_probe.lua").read_text(encoding="utf-8") + "\n" + source
    if cfg.get("roofProbe"):
        source = (PROBES / "roof_probe.lua").read_text(encoding="utf-8") + "\n" + source
    if cfg.get("irvingtonProbe"):
        source = (PROBES / "irvington_probe.lua").read_text(encoding="utf-8") + "\n" + source
    (lua / "ZMPlaytest.lua").write_text("local cfg = {" + literal + "}\n" + source, encoding="utf-8")
    (cache / "probe.json").write_text(json.dumps(cfg, indent=2), encoding="utf-8")


def stage(cache: Path, mod: Path | None, control=False, replay_key=None, heat=None,
          seed=4242, heat_auto=False, neighbor=None, zone_probe=False) -> None:
    options = ["version=8", "width=1280", "height=800", "fullScreen=false",
               "lockCursorToWindow=false", "borderless=false", "language=EN",
               "showSurvivalGuide=false", "showWelcomeMessage2=false"]
    # Only a tester's explicit choice may carry over a previously accepted version.
    # Leave a fresh client's terms prompt untouched by default.
    source_ini = os.environ.get("ZM_TEST_OPTIONS_INI")
    if source_ini:
        original = Path(source_ini)
        if not original.is_absolute() or original.name.lower() != "options.ini" or not original.is_file():
            raise ValueError("ZM_TEST_OPTIONS_INI must name an existing options.ini by absolute path.")
        with original.open(encoding="utf-8-sig", errors="ignore") as stream:
            options.extend(line.strip() for line in stream
                           if re.fullmatch(r"termsOfServiceVersion=\d+", line.strip()))
    (cache / "options.ini").write_text("\n".join(options) + "\n", encoding="utf-8")
    if heat:
        return stage_heat(cache, mod, heat, seed, replay_key, heat_auto, neighbor, zone_probe)
    if control:
        lua = cache/"mods"/PROBE/"42/media/lua/client"
        lua.mkdir(parents=True)
        (cache/"mods"/PROBE/"common").mkdir()
        (cache/"mods"/PROBE/"42/mod.info").write_text(f"name=Map control\nid={PROBE}\n")
        (cache/"mods/default.txt").write_text(f"VERSION = 1,\nmods\n{{\n mod = {PROBE},\n}}\nmaps\n{{\n}}\n")
        (cache/"mods/reset-mods-42_00.txt").write_text("Fresh Build 42 profile\n")
        source = (PROBES / "playtest.lua").read_text(encoding="utf-8")
        cfg = "local cfg = {control=true, map='Muldraugh, KY', x=11130, y=8314, z=0}\n"
        if replay_key:
            cfg = ("local cfg = {control=true, map='Muldraugh, KY', x=8973, y=9198, z=0, "
                   + "reload=false, replayKey=" + json.dumps(replay_key) + "}\n")
        (lua/"ZMPlaytest.lua").write_text(cfg+source,encoding="utf-8")
        return
    if not mod:
        return

    mod = mod.resolve(strict=True)
    if not mod.is_relative_to(ROOT) or not (mod / "42/mod.info").is_file():
        raise ValueError("Pass the generated project-local mod folder containing 42/mod.info")
    cfg = json.loads((mod.parent / "probe.json").read_text(encoding="utf-8-sig"))
    for key in KEYS:
        if type(cfg[key]) is not int:
            raise ValueError(f"Expected integer for {key}")
    for key in ("id", "map", "room", "markerTile", "furnitureTile"):
        if key == "furnitureTile" and key not in cfg:
            continue
        if not re.fullmatch(r"[\w .,'()-]+", cfg[key]) or "/" in cfg[key] or ".." in cfg[key]:
            raise ValueError(f"Unsupported {key} in probe.json")
    if "," in cfg["id"] or cfg["id"] == PROBE:
        raise ValueError("Invalid mod id")
    mods = cache / "mods"
    mods.mkdir()
    shutil.copytree(mod, mods / mod.name)
    probe = mods / PROBE
    (probe / "common").mkdir(parents=True)
    lua = probe / "42/media/lua/client"
    lua.mkdir(parents=True)
    (probe / "42/mod.info").write_text(
        f"name=KnoxDraft local check\nid={PROBE}\nrequire={cfg['id']}\n", encoding="utf-8")
    fields = KEYS + ["id", "map", "room", "markerTile"]
    if cfg.get("furnitureTile"):
        fields.append("furnitureTile")
    literal = ", ".join(f"{key} = {json.dumps(cfg[key], ensure_ascii=False)}" for key in fields)
    if cfg.get("nativeCheck") is True:
        item = mod.parent.parent / "Workshop" / cfg["id"]
        assert item.resolve().is_relative_to(ROOT) and item.is_dir()
        shutil.copytree(item, cache/"Workshop"/cfg["id"])
        literal += ", nativeCheck=true"
        if cfg.get("group") is True:
            literal += ", group=true"
    source = (PROBES / "playtest.lua").read_text(encoding="utf-8")
    if cfg.get("roomCheck") is True:
        if cfg.get("nativeCheck") is not True:
            raise ValueError("roomCheck requires nativeCheck")
        source = (PROBES / "room_probe.lua").read_text(encoding="utf-8-sig") + "\n" + source
        literal += ", roomCheck=true"
        if cfg.get("designed") is True:
            literal += ", designed=true"
    if cfg.get("heatEnabled") is True:
        order = "DEFAULT" if heat_auto else heat_map_order(cfg.get("mapOrder", "DEFAULT"))
        literal += f", heatEnabled=true, heatSeed={json.dumps(str(seed))}, mapOrder={json.dumps(order)}"
    if replay_key:
        literal += ", replayKey=" + json.dumps(replay_key) + ", reload=false"
    (lua / "ZMPlaytest.lua").write_text("local cfg = {" + literal + "}\n" + source, encoding="utf-8")
    (cache / "probe.json").write_text(json.dumps(cfg, indent=2), encoding="utf-8")
    (mods / "default.txt").write_text(
        "VERSION = 1,\n\nmods\n{\n    mod = " + cfg["id"] + ",\n    mod = " + PROBE +
        ",\n}\n\nmaps\n{\n}\n", encoding="utf-8")
    # Otherwise B42's one-time B41 mod migration empties this new profile's mod list.
    (mods / "reset-mods-42_00.txt").write_text("Fresh Build 42 profile\n", encoding="utf-8")


def signal(proc: subprocess.Popen, close: bool, capture: Path | None = None) -> bool:
    """Only address the specific client's window. No focus, keyboard or cursor changes."""
    api = ct.WinDLL("user32", use_last_error=True)
    enum_type = ct.WINFUNCTYPE(win.BOOL, win.HWND, win.LPARAM)
    api.EnumWindows.argtypes = [enum_type, win.LPARAM]
    api.GetWindowThreadProcessId.argtypes = [win.HWND, ct.POINTER(win.DWORD)]
    api.GetWindowTextW.argtypes = [win.HWND, win.LPWSTR, ct.c_int]
    api.PostMessageW.argtypes = [win.HWND, win.UINT, win.WPARAM, win.LPARAM]
    sent = False

    @enum_type
    def visit(hwnd, _):
        nonlocal sent
        owner = win.DWORD()
        api.GetWindowThreadProcessId(hwnd, ct.byref(owner))
        if owner.value != proc.pid or proc.poll() is not None:
            return True
        name = ct.create_unicode_buffer(256)
        api.GetWindowTextW(hwnd, name, len(name))
        if "zomboid" not in name.value.lower():
            return True
        if capture:
            # GL_FRONT can read back black on Windows. Capture just this client's HWND.
            from PIL import ImageGrab
            try:
                capture.parent.mkdir(exist_ok=True)
                image = ImageGrab.grab(window=hwnd)
                image.save(capture)
                sent = True
            except OSError as exc:
                print("Window capture failed:",exc)
        elif close:
            sent = bool(api.PostMessageW(hwnd, 0x0010, 0, 0))  # WM_CLOSE
        else:
            # Only after "game loading took ..." while the client waits for Click to Start.
            sent = bool(api.PostMessageW(hwnd, 0x0201, 1, 0x00100010))
            time.sleep(0.22)
            if proc.poll() is None:
                api.PostMessageW(hwnd, 0x0202, 0, 0x00100010)
        return False

    api.EnumWindows(visit, 0)
    return sent


def read_log(cache: Path) -> str:
    path = cache / "console.txt"
    return path.read_text(encoding="utf-8", errors="replace") if path.exists() else ""


def error_lines(log: str) -> list[str]:
    return [line for line in log.splitlines() if re.match(r"^ERROR\s*:|^Exception in thread", line)]


def baseline_diff(cache: Path, errors: list[str], heat=None, neighbor=False) -> dict:
    version = cache / "version.txt"
    runs = cache.parent.parent if cache.name == "reload" else cache.parent
    if heat:
        # Matching the map area matters. Some locations already contain
        # unmapped stock sprites whose errors also appear without the mod.
        phase = "reload/report.json" if cache.name == "reload" else "report.json"
        prefix = "heatpeercontrol-*/" if neighbor else "heatcontrol-*/"
        candidates = sorted(runs.glob(prefix + phase), reverse=True)
        if cache.name != "reload":
            candidates += sorted(runs.glob(prefix + "fresh-report.json"), reverse=True)
    elif cache.name == "reload":
        candidates = sorted(runs.glob("roomcontrol-*/reload/report.json"), reverse=True)
    else:
        candidates = (sorted(runs.glob("roomcontrol-*/fresh-report.json"), reverse=True)
                      if (cache/"probe.json").is_file() and
                      json.loads((cache/"probe.json").read_text()).get("roomCheck") else [])
        candidates += sorted(runs.glob("control-*/report.json"), reverse=True)
        candidates += sorted(runs.glob("baseline-*/report.json"), reverse=True)
    for result in candidates:
        recorded = result.parent / "version.txt"
        if version.is_file() and recorded.is_file() and version.read_bytes() == recorded.read_bytes():
            prior = json.loads(result.read_text(encoding="utf-8"))
            if heat:
                other = prior.get("heat", {})
                if other.get("area") != heat["area"] or other.get("settings") != heat["settings"]:
                    continue
            if prior.get("passed"):
                originals = error_lines(read_log(result.parent))
                extra = Counter(errors) - Counter(originals)
                diff = dict(baseline=result.parent.relative_to(runs).as_posix(), additionalErrorCount=extra.total(),
                            additionalErrors=list(extra)[:10])
                if heat:
                    diff["controlCells"] = prior["heat"]["neighboringCells"]
                return diff
    return dict(baseline=None)


@contextmanager
def game_slot(folder, timeout=480):
    """Queue automated clients and wait for other Windows game sessions to exit."""
    import msvcrt
    deadline = time.monotonic() + timeout
    with (folder / "game-slot.lock").open("a+b") as lock:
        lock.seek(0)
        while True:
            try:
                msvcrt.locking(lock.fileno(), msvcrt.LK_NBLCK, 1)
                break
            except OSError:
                if time.monotonic() >= deadline:
                    raise TimeoutError("Another Zomboid test still owns the game slot.")
                time.sleep(2)
        # Holding the file handle also serializes launches across processes.
        # The lock is released on close, including interpreter termination.
        while True:
            listing = subprocess.check_output(
                ["tasklist.exe", "/NH", "/FO", "CSV", "/FI", "IMAGENAME eq ProjectZomboid*"],
                timeout=15, creationflags=subprocess.CREATE_NO_WINDOW)
            if not re.search(rb'(?im)^"ProjectZomboid(?:32|64)?\.exe",', listing):
                break
            if time.monotonic() >= deadline:
                raise TimeoutError("A Zomboid client is already running. No test client started.")
            time.sleep(3)
        yield


def run_client(args, cache, label):
    with game_slot(ROOT / "test-environment"):
        return _run_client(args,cache,label)


def _run_client(args, cache, label):
    print(f"Profile: {cache}", flush=True)
    command = [str(GAME / "ProjectZomboid64.exe"), f"-cachedir={cache}",
               "-nosteam", "-modfolders", "mods", "-nosound", "-novoip"]
    if label != "reload":
        command.append("-debug")
    start = time.monotonic()
    done = False
    next_click = 0
    observed = set()
    # SQLite's JDBC loader cleans up other temporary libraries at startup.
    # Isolate the client from other applications using the same loader.
    scratch = cache / "temp"
    scratch.mkdir(exist_ok=True)
    env = dict(os.environ, TEMP=str(scratch), TMP=str(scratch))
    env.pop("ZM_TEST_OPTIONS_INI", None)
    with (cache / "launcher.log").open("wb") as launchlog:
        proc = subprocess.Popen(command, cwd=GAME, env=env, stdout=launchlog, stderr=subprocess.STDOUT)
        print(f"Test client PID {proc.pid}", flush=True)
        try:
            while proc.poll() is None and time.monotonic() - start < args.timeout:
                time.sleep(0.5)
                log = read_log(cache)
                now = time.monotonic()
                for detail in re.findall(r"(?:ZMTEST\|[^\r\n]+|STATE: exit zombie.gameStates.\w+|game loading took .+)", log):
                    if detail not in observed:
                        print(detail, flush=True)
                        observed.add(detail)
                        if detail in {"ZMTEST|CAPTURE|probe.png","ZMTEST|CAPTURE|map.png"}:
                            signal(proc, False, cache/"Screenshots"/("window-"+detail.split("|")[-1]))
                if not log and now - start > 25:
                    print("Profile did not receive console.txt. Stopping the test client.", flush=True)
                    break
                if args.baseline:
                    if "STATE: exit zombie.gameStates.TermsOfServiceState" in log:
                        done = True
                        break
                elif "ZMTEST|RESULT|" in log:
                    done = True
                    break
                elif ("game loading took " in log and ("ZMTEST|NEW_GAME" in log or "ZMTEST|RELOAD|" in log)
                      and "ZMTEST|ENTER" not in log and "STATE: exit zombie.gameStates.GameLoadingState" not in log
                      and now >= next_click):
                    signal(proc, False)
                    next_click = now + 2
        finally:
            if not args.baseline and done and proc.poll() is None:
                try:
                    proc.wait(timeout=18)
                except subprocess.TimeoutExpired:
                    pass
            if proc.poll() is None:
                signal(proc, True)
                try:
                    proc.wait(timeout=15)
                except subprocess.TimeoutExpired:
                    proc.terminate()  # Only this invocation's own disposable client.
                    proc.wait(timeout=15)

    log = read_log(cache)
    markers = re.findall(r"ZMTEST\|([^\r\n]+)", log)
    errors = error_lines(log)
    saves = [str(p.relative_to(cache)) for p in (cache / "Saves").rglob("map_ver.bin")]
    passed = ("STATE: exit zombie.gameStates.TermsOfServiceState" in log if args.baseline
              else "RESULT|PASS" in markers and bool(saves))
    report = dict(profile=str(cache), phase=label, exitCode=proc.returncode, elapsed=round(time.monotonic() - start, 1),
                  debug="-debug" in command,
                  passed=passed and proc.returncode == 0, markers=markers, errorCount=len(errors),
                  firstErrors=errors[:10], saves=saves, screenshot=(cache / "Screenshots/probe.png").exists(),
                  mapScreenshot=(cache / "Screenshots/map.png").exists())
    probe = json.loads((cache/"probe.json").read_bytes()) if args.mod else {}
    if getattr(args, "heat_probe", None) or probe.get("heatEnabled"):
        report["lotDirectories"] = [m.partition("|")[2] for m in markers if m.startswith("LOT_DIR|")]
        report["heatLog"] = [row.partition("ZMHEAT | ")[2] for row in log.splitlines() if "ZMHEAT | " in row]
        report["heatSettings"] = dict(value.split("=", 1) for m in markers if m.startswith("HEAT_SETTINGS|")
                                      for value in m.split("|")[1:])
        if (not report["lotDirectories"] or not report["heatSettings"] or
                any(re.search(r"\b(?:error|fail|failed|failure)\b", line, re.I) for line in report["heatLog"])):
            report["passed"] = False
    if getattr(args, "heat_probe", None):
        samples, chunks, counts, neighbors = [], [], {}, {}
        settings = report["heatSettings"]
        for marker in markers:
            fields = marker.split("|")
            if fields[0] == "ROSEWOOD_COUNTS":
                neighbors[fields[1]+"_"+fields[2]] = dict(rooms=int(fields[3]), buildings=int(fields[4]))
            if fields[0] == "META_COUNTS":
                counts = dict(rooms=int(float(fields[1])), buildings=int(float(fields[2])))
            if fields[0] == "DENSITY":
                chunks.append([int(float(n)) for n in fields[1:]])
            if fields[0] == "ZEDS":
                samples.append(dict(zip(("frame","outdoor","indoor","total","loadedChunks","worldTotal"),
                                        [int(float(n)) for n in fields[1:]], strict=True)))
        report["heat"] = dict(area=args.heat_probe, settings=settings, chunks=chunks, samples=samples,
                              cellCounts=counts, neighboringCells=neighbors,
                              peakOutdoor=max((s["outdoor"] for s in samples), default=0))
        count = args.heat_probe[2]*args.heat_probe[3]//64
        if (len(chunks) != count or len(samples) < 3 or not settings or
                not any(s["loadedChunks"] == count for s in samples)):
            report["passed"] = False
        x, y, w, h = args.heat_probe
        if getattr(args, "heat_auto", False) and ((x+w//2)//256, (y+h//2)//256) == (32, 46):
            from cell_reader import _header, _Reader
            source = GAME / "media/maps/Muldraugh, KY"
            expected = {}
            for key in ("31_45", "31_46", "32_45", "32_46"):
                original = _header(_Reader(source / (key + ".lotheader")))
                expected[key] = dict(rooms=len(original.rooms), buildings=len(original.buildings))
            # Procedural basements can add rooms and buildings after loading.
            # Native counts are a floor. Match live totals to a same-seed control.
            report["heat"]["headerCells"] = expected
            if any(neighbors.get(k, {}).get(field, -1) < value
                   for k, counts in expected.items() for field, value in counts.items()):
                report["passed"] = False
    if label == "reload":
        if ("NEW_GAME" in markers or not any(m.startswith("RELOAD|") for m in markers) or
                not any(m.startswith("CHECK|reload_token|PASS|") for m in markers)):
            report["passed"] = False
    if args.mod:
        report.update(baseline_diff(cache, errors, report.get("heat"), bool(probe.get("heatNeighbor"))))
        if "headerCells" in report.get("heat", {}):
            report["heat"]["expectedCells"] = report.get("controlCells")
            if report["heat"]["neighboringCells"] != report.get("controlCells"):
                report["passed"] = False
        map_errors = [line for line in errors if any(tag in line for tag in
                      ("WorldMapXML","WorldMapBinary","BuildingRoomsEditor","Alder Rest","ZMPlaytest","ZM_AlderRest"))]
        report["mapErrors"] = map_errors
        if probe.get("roomCheck"):
            report["roomLog"] = [row.partition("ZMROOM | ")[2] for row in log.splitlines() if "ZMROOM | " in row]
            if (not report.get("baseline") or len(report["roomLog"])!=1
                    or " | verified " not in report["roomLog"][0]):
                report["passed"]=False
        if map_errors or "Exception in thread" in log or (
                (probe.get("nativeCheck") or "heatSettings" in report) and report.get("additionalErrorCount",0)>0):
            report["passed"] = False
    if not report["passed"]:
        print("\n".join(log.splitlines()[-14:]))
    return report


def save_digest(folder):
    digest = sha256()
    for path in sorted(folder.rglob("*")):
        if path.resolve()!=path:
            raise ValueError("Unexpected redirected save path")
        if path.is_file():
            digest.update(path.relative_to(folder).as_posix().encode()+b"\0")
            digest.update(sha256(path.read_bytes()).digest())
    return digest.hexdigest()


def prepare_reload(cache, saves):
    """Keep both sets of logs, screenshots and save data independently inspectable."""
    if len(saves)!=1:
        raise ValueError("Expected exactly one fresh save")
    save = cache / saves[0]
    name = save.parent.name
    if (not re.fullmatch(r"[0-9]{4,20}", name) or save.resolve()!=cache/"Saves"/"Sandbox"/name/"map_ver.bin"
            or not (save.parent/"players.db").is_file()):
        raise ValueError("Missing the freshly created Sandbox player save")
    target = cache/"reload"
    target.mkdir()
    for sub in ("mods","Workshop"):
        if (cache/sub).is_dir():
            shutil.copytree(cache/sub,target/sub)
    for sub in ("options.ini","latestSave.ini","probe.json"):
        if (cache/sub).is_file():
            shutil.copy2(cache/sub,target/sub)
    copy = target/"Saves"/"Sandbox"/name
    before = save_digest(save.parent)
    shutil.copytree(save.parent,copy)
    if save_digest(copy)!=before:
        raise ValueError("The reload copy differs from the fresh save")
    observer = target/"mods"/PROBE/"42/media/lua/client/ZMPlaytest.lua"
    config, source = observer.read_text(encoding="utf-8").split("\n",1)
    observer.write_text(config+f'\ncfg.reload = true\ncfg.saveName = "{name}"\n'+source,encoding="utf-8")
    return target, before


def run(args):
    runs = ROOT / "test-environment"
    runs.mkdir(exist_ok=True)
    if runs.resolve().parent != ROOT:
        raise ValueError("Test environment must remain inside the KnoxDraft project folder")
    label = "baseline" if args.baseline else ("control" if args.control else "map")
    if args.control and args.reload:
        label="roomcontrol"
    heat = getattr(args, "heat_probe", None)
    if heat:
        label = "heatcontrol" if args.control else "heatmap"
        if args.control and getattr(args, "heat_neighbor", None):
            label = "heatpeercontrol"
    cache = Path(tempfile.mkdtemp(prefix=label + datetime.now().strftime("-%m%d-%H%M%S-"), dir=runs))
    replay = getattr(args,"reload",False)
    stage(cache, args.mod, args.control, cache.name if replay else None, heat,
          getattr(args, "heat_seed", 4242), getattr(args, "heat_auto", False),
          getattr(args, "heat_neighbor", None), getattr(args, "zone_probe", False))
    report = run_client(args,cache,label)
    if replay:
        (cache/"fresh-report.json").write_text(json.dumps(report,indent=2),encoding="utf-8")
        if report["passed"]:
            try:
                target, digest = prepare_reload(cache,report["saves"])
                second = run_client(args,target,"reload")
                second["sourceSaveSHA256"] = digest
                (target/"report.json").write_text(json.dumps(second,indent=2),encoding="utf-8")
            except (OSError,ValueError,subprocess.SubprocessError) as error:
                second = dict(passed=False,error=str(error))
            report["reload"] = second
            report["passed"] = second["passed"]
        else:
            report["reload"] = dict(passed=False,skipped="Fresh game failed")
    (cache / "report.json").write_text(json.dumps(report, indent=2), encoding="utf-8")
    print(json.dumps(report, indent=2))
    return 0 if report["passed"] else 1


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    mode = parser.add_mutually_exclusive_group(required=True)
    mode.add_argument("--baseline", action="store_true", help="Check cache isolation without any mods")
    mode.add_argument("--control", action="store_true", help="Load the vanilla cell with only the test observer")
    mode.add_argument("--mod", type=Path, help="Individual mod root next to probe.json")
    parser.add_argument("--timeout", type=int, default=180, help="Client timeout in seconds")
    parser.add_argument("--reload",action="store_true",help="Continue an exact copy of the fresh save without debug")
    parser.add_argument("--heat-probe", type=int, nargs=4, metavar=("X", "Y", "W", "H"),
                        help="Measure live outdoor population in an 8-tile aligned world rectangle")
    parser.add_argument("--heat-seed", type=int, default=4242, help="World seed for the paired heat checks")
    parser.add_argument("--heat-auto", action="store_true", help="Use the game's DEFAULT map order for heat mods")
    parser.add_argument("--heat-neighbor", type=Path, help="Stage a second map in the same population region")
    parser.add_argument("--zone-probe", action="store_true", help="Check the zone tool exports at 35,35 and 41,39")
    parser.add_argument("--vehicle-probe", action="store_true", help="Check native and authored parking in cell 32,46")
    parser.add_argument("--vehicle-mix", action="store_true", help="Probe mixed weights, authored zones and profession spawns")
    parser.add_argument("--forest-probe", action="store_true", help="Read all ground objects in a 24 by 24 woodland plot in 32,46")
    args = parser.parse_args()
    if args.forest_probe:
        if args.vehicle_probe or args.vehicle_mix or args.zone_probe or args.heat_neighbor:
            parser.error("Choose a single forest test")
        args.heat_probe = [8304, 11904, 24, 24]
        args.zone_probe = "forest"
    elif args.vehicle_probe or args.vehicle_mix:
        if args.zone_probe:
            parser.error("Choose a single zone test")
        args.heat_probe = [8320, 11824, 8, 8]
        args.zone_probe = "mix" if args.vehicle_mix else "vehicles"
    elif args.zone_probe:
        args.heat_probe = [8968, 9192, 8, 8]
    if args.heat_neighbor and not (args.heat_auto and args.heat_probe):
        parser.error("--heat-neighbor requires --heat-auto and --heat-probe")
    if args.heat_auto and not (args.mod or args.heat_neighbor):
        parser.error("--heat-auto requires a test map")
    if args.heat_probe and args.baseline:
        parser.error("--heat-probe requires --mod or --control")
    if args.reload and args.baseline:
        parser.error("--reload requires --mod or --control")
    raise SystemExit(run(args))
