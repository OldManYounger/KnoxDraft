# SPDX-License-Identifier: MPL-2.0
"""Read vehicle choices as data and write map-specific B42 parking distributions."""
from functools import lru_cache
from hashlib import sha256
import json
import os
from pathlib import Path
import re

from editor_model import ensure
from vanilla import GAME, SOURCE


DEFAULTS = dict(spawnRate=16, baseVehicleQuality=1, chanceToPartDamage=0,
                chanceToSpawnKey=70, chanceToSpawnBurnt=0, chanceToSpawnNormal=0,
                chanceToSpawnSpecial=0, chanceOfOverCar=0, randomAngle=False, forceSpawn=False)
_MODEL = re.compile(r"[A-Za-z_][A-Za-z0-9_]*\.[A-Za-z0-9_]+")
_SCRIPTS = re.compile(r"(?m)^[ \t]*(module|vehicle)\s+([A-Za-z0-9_]+)\s*\{")
_ENTRY = re.compile(
    r'(?:VehicleZoneDistribution\.(\w+)\.vehicles|(\w+))\["([\w.]+)"\]\s*=\s*'
    r'\{\s*index\s*=\s*(-?\d+),\s*spawnChance\s*=\s*([0-9.]+)\s*\}')
_SETTING = re.compile(r'VehicleZoneDistribution\.(\w+)(?:\.(\w+))?\s*=\s*([\w.]+)')


def _parse(text):
    """Recognize the shipped assignments, shared tables and aliases without running Lua."""
    pools, settings, aliases = {}, {}, {}
    for line in re.sub(r"--\[\[.*?\]\]", "", text, flags=re.S).splitlines():
        line = line.partition("--")[0].strip().rstrip(";")
        if match := _ENTRY.fullmatch(line):
            key, shared, script, skin, weight = match.groups()
            if "." not in script:
                script = "Base."+script
            # Repeated Lua keys overwrite the previous weight.
            pools.setdefault(key or shared, {})[script] = (int(skin), float(weight))
        elif match := _SETTING.fullmatch(line):
            key, field, value = match.groups()
            if not field and value.startswith("VehicleZoneDistribution."):
                aliases[key] = value.split(".")[1]
            elif field == "vehicles" and value in pools:
                pools[key] = pools[value]
            elif field in DEFAULTS or field == "specialCar":
                settings.setdefault(key, {})[field] = json.loads(value)

    result = {}
    for name, pool in pools.items():
        if name == "trafficjamVehicles" or not pool:
            continue
        # VehicleType rolls normal replacements only for special cars, and vice versa.
        values = dict(DEFAULTS, **settings.get(name, {}))
        if values.pop("specialCar", False):
            values["chanceToSpawnSpecial"] = 0
            values["chanceToSpawnNormal"] = settings[name].get("chanceToSpawnNormal", 80)
        else:
            values["chanceToSpawnNormal"] = 0
            values["chanceToSpawnSpecial"] = settings.get(name, {}).get("chanceToSpawnSpecial", 5)
        scale = 100 if any(not w.is_integer() for _, w in pool.values()) else 1
        values["vehicles"] = [dict(id=script, skin=i, weight=round(w*scale))
                              for script, (i, w) in pool.items()]
        result[name] = values
    for name, source in aliases.items():
        if source in result:
            result[name] = result[source]
    # The chunk loader recognizes these variants before normal table lookup.
    for direction in "nesw":
        key = "trafficjam" + direction
        if key in result:
            result["r"+key] = result[key]
    return result


@lru_cache(maxsize=1)
def _distributions():
    path = GAME/"media/lua/shared/VehicleZoneDefinition.lua"
    result = _parse(path.read_text(encoding="utf-8-sig"))
    ensure("medium" in result and "parkingstall" in result,
           "Could not read the installed vehicle distributions.")
    return result


def _script_files(root, directories):
    from atlas import _plain
    pending = [(d, 0) for d in directories if _plain(d, folder=True) and d.resolve().is_relative_to(root)]
    count = total = 0
    while pending:
        folder, depth = pending.pop()
        with os.scandir(folder) as entries:
            for entry in entries:
                count += 1
                ensure(count<=16384, "Too many vehicle script entries.")
                path = Path(entry.path)
                if depth < 16 and _plain(path, folder=True):
                    pending.append((path, depth+1))
                elif path.suffix.lower()==".txt" and _plain(path):
                    if path.stat().st_size > 4*1024*1024:
                        continue
                    with path.open("rb") as stream:
                        raw = stream.read(4*1024*1024+1)
                    total += len(raw)
                    ensure(total<=64*1024*1024, "Vehicle scripts exceed 64 MiB.")
                    yield raw.decode("utf-8-sig",errors="replace")


def _scripts(root, directories):
    """Index script declarations only. Never use a mod ID as a filesystem path."""
    models = set()
    for data in _script_files(root, directories):
        if "vehicle" not in data:
            continue
        module = None
        declarations = re.sub(r"(?s)/\*.*?(?:\*/|\Z)|//[^\n]*", "", data)
        for match in _SCRIPTS.finditer(declarations):
            kind, name = match.groups()
            if kind == "module":
                module = name
            elif module and len(module)+len(name)<128 and _MODEL.fullmatch(module+"."+name):
                models.add(module+"."+name)
                ensure(len(models)<=10000, "Too many vehicle models.")
    return models


@lru_cache(maxsize=128)
def _provider(ident):
    from atlas import WORKSHOP, inventory, _native_dirs, _plain

    root = inventory()[1].get(ident)
    if not WORKSHOP or not root or root.resolve()!=root or not root.is_relative_to(WORKSHOP.resolve()):
        return set()
    try:
        return _scripts(root, (v/"media/scripts" for v in _native_dirs(root)
                               if _plain(v/"media", folder=True)))
    except (OSError, ValueError):
        return set()


@lru_cache(maxsize=1)
def _stock():
    distributions = _distributions()
    models = _scripts(GAME.resolve(), [GAME/"media/scripts/generated/vehicles"])
    names = set(re.findall(r'name\s*=\s*"([^"]+)"\s*,\s*type\s*=\s*"ParkingStall"',
                           (SOURCE/"objects.lua").read_text(encoding="utf-8-sig")))
    known = {name.lower() for name in distributions}
    return models, sorted(n for n in names if n.lower() not in known)


def catalog(dependencies=()):
    """Offer vanilla scripts and suggestions from explicitly selected providers only."""
    from atlas import ID

    ensure(isinstance(dependencies, (list, tuple)) and len(dependencies)<=100 and
           all(isinstance(s, str) and s.strip(" .")==s and ID.fullmatch(s) for s in dependencies),
           "Invalid vehicle dependencies.")
    stock, unsupported = _stock()
    providers = {}
    for ident in sorted(set(dependencies)):
        for model in _provider(ident):
            providers.setdefault(model, []).append(ident)
    return dict(distributions=_distributions(), defaults=DEFAULTS, unsupported=unsupported,
                models=sorted(stock.union(providers)), providers=providers)


def warnings(doc):
    """Warn about unverified scripts without preventing portable mod projects."""
    required = {item["id"] for row in doc.get("gameplay", []) if row["kind"] == "parking"
                for item in row.get("vehicle", {}).get("custom", {}).get("vehicles", [])}
    if not required:
        return []
    models = set(catalog(doc.get("dependencies", []))["models"])
    missing = sorted(required - models)
    issues = ["Vehicle script not found: "+model+". Check the spelling and add its provider in Mod details."
              for model in missing[:10]]
    if len(missing) > 10:
        issues.append(str(len(missing)-10)+" more vehicle scripts could not be verified.")
    return issues


def validate(entry):
    """Validate the parking-specific fields after the common box checks."""
    direction = entry["value"]
    ensure(direction in ("N", "E", "S", "W", "auto"), "Invalid vehicle direction.")
    vehicle = entry.get("vehicle", {})
    ensure(isinstance(vehicle, dict) and vehicle.keys() <= {"distribution", "faceDirection", "custom"},
           "Invalid parking settings.")
    name = vehicle.get("distribution", "medium")
    ensure(isinstance(name, str) and (name == "medium" or name in _distributions()),
           "Unknown vehicle distribution. Select a supported preset or create a custom mix.")
    face = vehicle.get("faceDirection", False)
    ensure(type(face) is bool and not (direction == "auto" and face),
           "Forced parking requires an explicit direction.")
    if "custom" not in vehicle:
        return
    plan = vehicle["custom"]
    ensure(isinstance(plan, dict) and plan.keys() <= DEFAULTS.keys() | {"vehicles"},
           "Unknown custom vehicle fields.")
    for key, default in DEFAULTS.items():
        value = plan.get(key, default)
        if key == "baseVehicleQuality":
            ensure(type(value) in (int, float) and 0 <= value <= 1.2, "Vehicle quality must be 0–1.2.")
        elif type(default) is bool:
            ensure(type(value) is bool, "Invalid "+key+" flag.")
        else:
            ensure(type(value) is int and 0 <= value <= 100, key+" must be an integer from 0 to 100.")
    rows = plan.get("vehicles")
    ensure(isinstance(rows, list) and 1 <= len(rows) <= 256, "Choose 1–256 vehicles for the custom mix.")
    scripts = set()
    for row in rows:
        ensure(isinstance(row, dict) and row.keys() <= {"id", "weight", "skin"},
               "Invalid vehicle mix entry.")
        script, weight, skin = row.get("id"), row.get("weight"), row.get("skin", -1)
        ensure(isinstance(script, str) and len(script)<=128 and _MODEL.fullmatch(script),
               "Enter an exact vehicle script ID such as Base.Van.")
        ensure(script not in scripts, "Combine duplicate vehicle weights for "+script+".")
        ensure(type(weight) is int and 1 <= weight <= 100000, "Vehicle weights must be integers from 1 to 100000.")
        ensure(type(skin) is int and -1 <= skin <= 255, "Choose a skin from 0 to 255 or -1 for random.")
        scripts.add(script)


def distribution_name(entry, mod_id):
    """Use a deterministic private key so editing one mix never changes other stalls."""
    validate(entry)
    vehicle = entry.get("vehicle", {})
    name = vehicle.get("distribution", "medium")
    # B42 stores the declared name but lowercases zone lookups. Make private
    # lowercase copies of camel-case presets instead of rewriting game data.
    if "custom" not in vehicle and name == name.lower():
        return name
    payload = json.dumps([mod_id, vehicle.get("custom", name)], sort_keys=True, separators=(",", ":"))
    return "zmv_" + sha256(payload.encode()).hexdigest()[:24]


def parking_lua(entry, x, y, mod_id):
    name = distribution_name(entry, mod_id)
    direction = entry["value"]
    w, h = entry["box"][2:]
    props = ""
    if direction != "auto":
        face = ", FaceDirection = true" if entry.get("vehicle", {}).get("faceDirection") else ""
        props = ', properties = { Direction = "%s"%s }' % (direction, face)
    return ('    { name = "%s", type = "ParkingStall", x = %d, y = %d, z = 0, '
            'width = %d, height = %d%s },' % (name, x, y, w, h, props))


def _blend(plan):
    # specialCar also adds a table to *every* ordinary parking area's special
    # pool. Blend civilian weights locally to keep private vehicles local.
    normal = plan["chanceToSpawnNormal"]
    result = {}
    for share, pool in ((100-normal, plan["vehicles"]), (normal, _distributions()["parkingstall"]["vehicles"])):
        if not share:
            continue
        total = sum(row["weight"] for row in pool)
        for row in pool:
            script = row["id"]
            skin, prior = result.get(script, (row.get("skin", -1), 0))
            result[script] = (skin, prior + share*row["weight"]/total)
    return result


def _definition(key, plan):
    fields = dict(DEFAULTS, **plan)
    result = ['VehicleZoneDistribution["'+key+'"] = {', "    vehicles = {"]
    for script, (skin, weight) in _blend(fields).items():
        result.append('        ["%s"] = {index = %d, spawnChance = %.12g},' % (script, skin, weight))
    result.append("    },")
    for name in DEFAULTS:
        # The ordinary share was folded into weights above.
        if name != "chanceToSpawnNormal":
            result.append("    "+name+" = "+json.dumps(fields[name])+",")
    result.append("}")
    return "\n".join(result)


def install(doc, version):
    """Install only new distributions into the project's generated mod."""
    plans = {}
    for entry in doc.get("gameplay", []):
        if entry["kind"] != "parking":
            continue
        key = distribution_name(entry, doc["id"])
        if key.startswith("zmv_"):
            vehicle = entry["vehicle"]
            plan = vehicle.get("custom")
            if plan is None:
                plan = _distributions()[vehicle["distribution"]]
            validate({"value":"auto", "vehicle":{"custom":plan}})
            plans[key] = plan
    if not plans:
        return 0
    ensure(re.fullmatch(r"[A-Za-z][A-Za-z0-9_-]{0,62}", doc["id"]), "Invalid map mod ID.")
    directory = Path(version)/"media/lua/shared"
    directory.mkdir(parents=True, exist_ok=True)
    # Bound the constants in one Lua chunk even for many distinct large tables.
    keys = sorted(plans)
    for i in range(0, len(keys), 32):
        path = directory/("ZMVehicles_%s_%04d.lua" % (doc["id"], i//32))
        with path.open("x", encoding="utf-8", newline="\n") as stream:
            stream.write("-- Map-specific vehicle pools. Ordinary cars are mixed into the model weights.\n")
            stream.write("VehicleZoneDistribution = VehicleZoneDistribution or {}\n")
            for key in keys[i:i+32]:
                stream.write(_definition(key, plans[key])+"\n")
    return len(plans)
