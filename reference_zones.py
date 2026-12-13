# SPDX-License-Identifier: MPL-2.0
"""Exact, project-scoped edits and exclusions for native objects.lua records."""
from collections import Counter, defaultdict
from copy import deepcopy
from functools import lru_cache
from hashlib import sha256
import json
from pathlib import Path
import re

from editor_model import ensure
import vanilla

# metazoneHandler.lua skips these objects. Terrain, streets and roomtones.lua
# supply separate data that must remain independent of a reference exclusion.
REFERENCE_ONLY = {"Vegitation", "DeepForest", "Forest", "TownZone", "Farm", "FarmLand",
                  "TrailerPark", "Nav", "RoomTone"}
ACTIVE = {"ParkingStall", "ZombiesType", "Basement", "Mannequin", "WorldGen", "Ranch",
          "SpawnPoint", "SpawnOrigin", "ZoneStory", "LootZone", "WaterFlow", "WaterZone",
          "Region", "BuildingName", "Animal"}
_ID = re.compile(r"zone-[0-9a-f]{32}")
_HEAD = r'\{\s*name\s*=\s*"(?P<name>[^"\\]*)"\s*,\s*type\s*=\s*"(?P<type>[^"\\]*)"\s*,\s*'
_RECT = re.compile(_HEAD + r'\s*,\s*'.join(
    rf'{k}\s*=\s*(?P<{k}>-?\d+)' for k in ("x","y","z","width","height")))
_GEOMETRY = re.compile(
    _HEAD + r'z\s*=\s*(?P<z>-?\d+)\s*,\s*geometry\s*=\s*"(?P<geometry>polygon|polyline)"\s*,\s*'
    r'(?:lineWidth\s*=\s*(?P<lineWidth>\d+)\s*,\s*)?'
    r'points\s*=\s*\{\s*(?P<points>-?\d+(?:\s*,\s*-?\d+)*)\s*,?\s*\}'
)
_TAIL = re.compile(r'\s*(?:,\s*properties\s*=\s*\{([^{}]*)\}\s*)?,?\s*\},?\s*')
_PROP = re.compile(r'\s*(\w+)\s*=\s*("[^"\\\x00-\x1f]*"|true|false|-?(?:\d+|\d*\.\d+))\s*(?:,|$)')


def _properties(raw):
    fields = {}
    while raw.strip():
        match = _PROP.match(raw)
        if not match or match[1] in fields:
            return None
        fields[match[1]] = float(match[2]) if match[2].startswith((".", "-.")) else json.loads(match[2])
        raw = raw[match.end():]
    return fields


def _parse(text):
    """Recognize the shipped flat table grammar without evaluating Lua."""
    table = re.fullmatch(r"\s*objects\s*=\s*\{(.*)\}\s*", text, re.DOTALL)
    ensure(table, "Unsupported vanilla objects.lua table.")
    records = []
    for raw in re.split(r"(?m)^[ \t]*(?=\{\s*name\s*=)", table[1]):
        match = _RECT.match(raw) or _GEOMETRY.match(raw)
        if not match:
            continue
        item = {k:v for k,v in match.groupdict().items() if v is not None}
        for key in ("x","y","z","width","height","lineWidth"):
            if key in item:
                item[key] = int(item[key])
        if "points" in item:
            points = item["points"] = [int(v) for v in item["points"].split(",")]
            if len(points) % 2 or len(points) < (6 if item["geometry"] == "polygon" else 4):
                continue
        elif item["width"] <= 0 or item["height"] <= 0:
            continue
        tail = _TAIL.fullmatch(raw[match.end():])
        if tail and tail[1] is not None:
            item["properties"] = _properties(tail[1])
        reason = ""
        if not tail or item.get("properties", {}) is None or item["type"] not in ACTIVE | REFERENCE_ONLY:
            reason = "This native record uses an unsupported zone type or properties."
        canonical = json.dumps(item, sort_keys=True, separators=(",", ":"))
        if reason:
            canonical += raw
        records.append((sha256(canonical.encode()).hexdigest()[:32], item, reason))

    counts = Counter(key for key, _, _ in records)
    occurrence = Counter()
    result = {}
    for key, item, reason in records:
        if counts[key] > 1:
            occurrence[key] += 1
            key = sha256(f"{key}-{occurrence[key]}".encode()).hexdigest()[:32]
            reason = "Identical native zone records cannot be distinguished safely."
        ensure("zone-"+key not in result, "Conflicting native zone identifiers.")
        result["zone-"+key] = item, reason
    return result


@lru_cache(maxsize=1)
def _read(path, mtime, size):
    return _parse(path.read_text(encoding="utf-8-sig"))


def _records(path):
    stat = path.stat()
    return _read(path, stat.st_mtime_ns, stat.st_size)


def _tokens(path, pattern):
    # Only consume identifiers from the installed text, never run game scripts.
    if not path.is_file():
        return set()
    return set(re.findall(pattern, path.read_text(encoding="utf-8-sig"), re.MULTILINE))


@lru_cache(maxsize=1)
def _definitions(path, mtime, size, assets):
    """Build typed form choices from native data and the installed game tables."""
    observed = defaultdict(set)
    for row, reason in _read(path, mtime, size).values():
        if reason:
            continue
        kind = row["type"]
        observed[kind, "name"].add(row["name"])
        for prop, value in row.get("properties", {}).items():
            observed[kind, prop].add(value)

    def choices(values, required=False):
        return dict(kind="choice", choices=sorted(values, key=lambda s:(s.casefold(), s)), required=required)

    def number(a, b, integer=False):
        return dict(kind="int" if integer else "number", min=a, max=b, required=True)

    zombies, mannequins = (p for p, _ in assets)
    scripts = _tokens(mannequins, r"^\s*mannequin\s+(\w+)\s*$")
    bool_field = dict(kind="bool")
    required_bool = dict(kind="bool", required=True)
    directions = "NESW"
    fields = {
        "ParkingStall": dict(Direction=choices(directions), FaceDirection=bool_field),
        "Animal": dict(AnimalType=choices(observed["Animal","AnimalType"]),
                       Action=choices(observed["Animal","Action"]), SpawnAnimals=bool_field),
        "Basement": dict(StairDirection=choices(directions, True), StairX=number(0,1023,True),
                         StairY=number(0,1023,True), Access=choices(observed["Basement","Access"])),
        "Mannequin": dict(Direction=choices(["N","NE","E","SE","S","SW","W","NW"]),
                          Script=choices(scripts | observed["Mannequin","Script"]), Female=bool_field,
                          Pose=choices(_tokens(mannequins, r"^\s*pose\s*=\s*(\w+)\s*,")),
                          Outfit=choices(_tokens(mannequins, r"^\s*outfit\s*=\s*(\w+)\s*,")),
                          Skin=choices(_tokens(mannequins, r"^\s*texture\s*=\s*(\w+)\s*,"))),
        "SpawnPoint": dict(Professions=choices(observed["SpawnPoint","Professions"], True)),
        "WaterFlow": dict(WaterDirection=number(0,360), WaterSpeed=number(0,2)),
        "WaterZone": dict(WaterShore=required_bool, WaterGround=required_bool),
        "WorldGen": dict(Rocks=bool_field),
        "RoomTone": dict(RoomTone=choices(observed["RoomTone","RoomTone"]),
                         EntireBuilding=bool_field, Action=choices(observed["RoomTone","Action"])),
        "Vegitation": dict(Direction=choices(directions)),
    }
    names = {k:observed[k,"name"] for k in ("ZoneStory", "Ranch", "LootZone", "ZombiesType")}
    names["ZombiesType"].update(_tokens(zombies, r"^ZombiesZoneDefinition\.(\w+)\s*="))
    ground = {"Basement", "ParkingStall", "Ranch", "Animal", "WorldGen", "SpawnOrigin",
              "WaterFlow", "WaterZone"}
    return {k:dict(names=choices(names.get(k, ()))["choices"], properties=fields.get(k, {}),
                   ground=k in ground) for k in sorted(ACTIVE | REFERENCE_ONLY)}


def schema():
    """Return the controls used to validate full replacements of native records."""
    path = vanilla.SOURCE/"objects.lua"
    stat = path.stat()
    media = vanilla.GAME/"media"
    files = [media/"lua/shared/NPCs/ZombiesZoneDefinition.lua", media/"scripts/generated/mannequins.txt"]
    assets = tuple((p, p.stat().st_mtime_ns if p.is_file() else None) for p in files)
    return deepcopy(_definitions(path, stat.st_mtime_ns, stat.st_size, assets))


def _bounds(origin, size):
    list(vanilla.coordinates(origin, size))
    a, b = origin[0]*256, origin[1]*256
    return a, b, a+size[0]*256, b+size[1]*256


def _box(item):
    if "points" not in item:
        return item["x"], item["y"], item["width"], item["height"]
    # B42 registers both endpoints in the zone bounds. Preserve the original
    # vertex sequence for matching, including repeated points and closed rings.
    xs, ys = item["points"][::2], item["points"][1::2]
    pad = item.get("lineWidth", 0)//2 if item["geometry"] == "polyline" else 0
    x, y = min(xs)-pad, min(ys)-pad
    return x, y, max(xs)+pad+1-x, max(ys)+pad+1-y


def _reason(item, reason, bounds):
    a, b, right, bottom = bounds
    x, y, w, h = _box(item)
    if x < a or y < b or x+w > right or y+h > bottom:
        return "This zone extends outside the project. Import all cells it covers to change it."
    return reason


def overlay(path, origin, size):
    bounds = a, b, right, bottom = _bounds(origin, size)
    result = []
    for key, (item, reason) in _records(path).items():
        x, y, w, h = _box(item)
        if x < right and y < bottom and x+w > a and y+h > b:
            reason = _reason(item, reason, bounds)
            row = dict(id=key, type=item["type"], name=item["name"], z=item["z"],
                       box=[x-a, y-b, w, h], removable=not reason, reason=reason,
                       referenceOnly=item["type"] in REFERENCE_ONLY, record=deepcopy(item),
                       properties=dict(item.get("properties") or {}))
            if "points" in item:
                row["geometry"] = item["geometry"]
                row["points"] = [v-(a if i%2 == 0 else b) for i,v in enumerate(item["points"])]
                if "lineWidth" in item:
                    row["lineWidth"] = item["lineWidth"]
            result.append(row)
    return result


def _validate_properties(row, original, definition):
    kind = row["type"]
    props = row.get("properties", {})
    original_props = original.get("properties", {})
    fields = definition["properties"]
    ensure(isinstance(props, dict) and set(props) <= fields.keys() | original_props.keys(),
           f"Unsupported {kind} properties.")
    for key, value in original_props.items():
        if key not in fields:
            ensure(type(props.get(key)) is type(value) and props[key] == value,
                   f"Preserve the unknown property {key}.")
    for key, field in fields.items():
        if key not in props:
            ensure(not field.get("required"), f"{kind} needs {key}.")
            continue
        value = props[key]
        rule = field["kind"]
        if rule == "choice":
            valid = isinstance(value, str) and value in field["choices"]
        elif rule == "bool":
            valid = type(value) is bool
        else:
            numbers = (int,) if rule == "int" else (int, float)
            valid = type(value) in numbers and field["min"] <= value <= field["max"]
        ensure(valid, f"Invalid {kind} property {key}.")
    if kind == "ParkingStall" and props.get("FaceDirection"):
        ensure("Direction" in props, "Choose a parking direction before forcing it.")
    if kind == "Basement":
        ensure(props["StairX"] < row["width"] and props["StairY"] < row["height"],
               "The basement stairs must be inside the footprint.")
    if kind == "Mannequin":
        ensure(props, "Mannequins need a direction, script or appearance.")


def _check_polygon(points):
    # Keep the submitted sequence for serialization. Ignore duplicate consecutive
    # coordinates and the optional closing vertex only during the shape checks.
    vertices = []
    for p in zip(points[::2], points[1::2]):
        if not vertices or p != vertices[-1]:
            vertices.append(p)
    if vertices[0] == vertices[-1]:
        vertices.pop()
    ensure(len(vertices) >= 3 and len(set(vertices)) == len(vertices),
           "A polygon needs at least three distinct corners without repeated loops.")
    edges = list(zip(vertices, vertices[1:]+vertices[:1]))
    ensure(sum(a*d-b*c for (a,b),(c,d) in edges), "A polygon must enclose an area.")

    def turn(a, b, c):
        return (b[0]-a[0])*(c[1]-a[1])-(b[1]-a[1])*(c[0]-a[0])

    # A self-crossing polygon can still have a nonzero signed area.
    for i,(a,b) in enumerate(edges):
        for j in range(i+2, len(edges)):
            if not i and j == len(edges)-1:
                continue
            c,d = edges[j]
            if any(max(a[k],b[k]) < min(c[k],d[k]) or max(c[k],d[k]) < min(a[k],b[k])
                   for k in (0,1)):
                continue
            ensure(turn(a,b,c)*turn(a,b,d) > 0 or turn(c,d,a)*turn(c,d,b) > 0,
                   "Polygon edges cannot cross.")


def _validate_edit(row, original, bounds, definitions):
    kind = original["type"]
    shape = original.get("geometry")
    ensure(isinstance(row, dict) and row.get("type") == kind and row.get("geometry") == shape,
           "Keep the original zone type and geometry.")
    definition = definitions[kind]
    required = {"name","type","z"} | ({"geometry","points"} if shape else {"x","y","width","height"})
    optional = {"properties"}
    if shape == "polyline":
        optional.add("lineWidth")
    ensure(required <= row.keys() <= required | optional, "Invalid native zone fields.")
    name = row["name"]
    ensure(isinstance(name, str), "Invalid native zone name.")
    if name != original["name"]:
        ensure(re.fullmatch(r"[A-Za-z0-9 .,'()_-]{0,80}", name), "Invalid native zone name.")
        if kind == "ParkingStall" and name:
            from vehicle_zones import catalog
            ensure(name.lower() in {k.lower() for k in catalog()["distributions"] if k == k.lower()},
                   "Choose a supported vehicle distribution or use a custom vehicle stall.")
        elif definition["names"]:
            ensure(name in definition["names"], f"Choose a known {kind} name.")
    ensure(type(row["z"]) is int and -32 <= row["z"] <= 31 and
           (not definition["ground"] or row["z"] == 0), "Invalid native zone floor.")
    if shape:
        points = row["points"]
        ensure(isinstance(points, list) and (6 if shape == "polygon" else 4) <= len(points) <= 512
               and len(points)%2 == 0 and all(type(v) is int for v in points),
               "Use integer coordinate pairs for the zone vertices.")
        if shape == "polyline":
            width = row.get("lineWidth", 0)
            ensure(type(width) is int and 0 <= width <= 64, "Invalid path width.")
            ensure(kind != "Animal" or width == original.get("lineWidth", 0),
                   "Animal paths do not support a line width.")
            ensure(any(p != tuple(points[:2]) for p in zip(points[2::2], points[3::2])),
                   "A path needs two distinct vertices.")
    else:
        ensure(all(type(row[k]) is int for k in ("x","y","width","height")) and
               row["width"] > 0 and row["height"] > 0, "Invalid native zone rectangle.")
    ensure(not _reason(row, "", bounds), "Edited zone extends outside the project.")
    if shape == "polygon" and points != original["points"]:
        # A few stock forest overlays have crossing edges. Translation keeps
        # that native outline intact. Require simple edges for a new shape.
        source = original["points"]
        delta = (points[0]-source[0], points[1]-source[1])
        if len(source) != len(points) or any(v-source[i] != delta[i%2] for i,v in enumerate(points)):
            _check_polygon(points)
    _validate_properties(row, original, definition)


def _signature(row):
    return (row["type"], row["name"], row["z"], row.get("geometry"), _box(row),
            tuple(row.get("points", ())), row.get("lineWidth", 0),
            tuple(sorted((row.get("properties") or {}).items())))


@lru_cache(maxsize=1)
def _occupied(path, mtime, size):
    by_shape = defaultdict(list)
    for key, (row, _) in _read(path, mtime, size).items():
        by_shape[_signature(row)].append(key)
    return by_shape


def _changes(doc):
    """Resolve against the trusted source before writing any outputs."""
    ids = doc.get("removedZones", [])
    edits = doc.get("editedZones", {})
    ensure("vanilla" in doc, "Only vanilla imports can change reference zones.")
    ensure(isinstance(ids, list) and len(ids) <= 10000
           and all(isinstance(i, str) and _ID.fullmatch(i) for i in ids)
           and len(set(ids)) == len(ids), "Invalid or duplicate removed zone IDs.")
    ensure(isinstance(edits, dict) and len(edits) <= 10000
           and all(isinstance(k,str) and _ID.fullmatch(k) for k in edits),
           "Invalid edited zone IDs.")
    ensure(not set(ids).intersection(edits), "A removed zone cannot also be edited.")
    if not ids and not edits:
        return [], []
    bounds = _bounds(doc["origin"], doc["size"])
    path = vanilla.SOURCE/"objects.lua"
    stat = path.stat()
    source = _read(path, stat.st_mtime_ns, stat.st_size)

    def lookup(key):
        ensure(key in source, "Unknown native zone. The installed map may have changed.")
        item, reason = source[key]
        reason = _reason(item, reason, bounds)
        ensure(not reason, reason)
        return item

    removed = [lookup(key) for key in ids]
    changed = []
    if edits:
        definitions = schema()
        occupied = _occupied(path, stat.st_mtime_ns, stat.st_size)
        affected = set(ids) | edits.keys()
        seen = set()
        for key, row in edits.items():
            original = lookup(key)
            _validate_edit(row, original, bounds, definitions)
            stamp = _signature(row)
            ensure(stamp not in seen and all(k in affected for k in occupied.get(stamp, ())),
                   "An identical native zone already exists here.")
            seen.add(stamp)
            if row != original:
                changed.append((original, row))
    return removed, changed


def resolve(doc):
    """Validate removals and edits, returning removed originals for existing callers."""
    return _changes(doc)[0]


def _lua(value):
    if isinstance(value, list):
        return "{" + ",".join(map(_lua, value)) + "}"
    if isinstance(value, dict):
        return "{" + ",".join(f"[{_lua(k)}]={_lua(v)}" for k, v in value.items()) + "}"
    ensure(type(value) in (int, float, bool, str), "Unsupported native zone property.")
    if isinstance(value, str):
        ensure(all(ord(c) >= 32 for c in value), "Invalid character in native zone data.")
    return json.dumps(value, ensure_ascii=False, allow_nan=False)


def install(doc, version, title, summary):
    """Write a shared component into the generated mod only, after source verification."""
    rows, changes = _changes(doc)
    active = [row for row in rows if row["type"] not in REFERENCE_ONLY]
    summary.update(removedZones=len(rows), removedReferenceOnly=len(rows)-len(active))
    edits = [(old, new) for old, new in changes if old["type"] not in REFERENCE_ONLY]
    if changes:
        summary.update(editedZones=len(changes), editedReferenceOnly=len(changes)-len(edits))
    if not active and not edits:
        return
    ensure(re.fullmatch(r"[A-Za-z][A-Za-z0-9_-]{0,62}", doc["id"]), "Invalid mod ID.")
    folder = version/"media/lua/shared"
    folder.mkdir(parents=True, exist_ok=True)
    script = Path(__file__).with_name("reference_zones.lua").read_text(encoding="utf-8")
    with (folder/("ZMZones_"+doc["id"]+".lua")).open("x", encoding="utf-8", newline="\n") as out:
        out.write(script.rstrip() + "\n\n")
        out.write(f'ZMReferenceZonesV2.plans[{_lua(doc["id"])}] = {{map={_lua(title)}, rows={{\n')
        for row in active + [old for old, _ in edits]:
            out.write("    " + _lua(row) + ",\n")
        out.write("}, replacements={\n")
        for i, (_, new) in enumerate(edits, start=len(active)+1):
            out.write(f"    [{i}]=" + _lua(new) + ",\n")
        out.write("}}\n")
