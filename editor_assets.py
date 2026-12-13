# SPDX-License-Identifier: MPL-2.0
"""Local B42 tilesheet catalog. No downloaded or generated artwork is shipped.

A sprite ID uses its absolute slot in a sheet, including transparent holes.
PNG bounds are relative to that slot. Empty strings in props are game flags.
The defined flag identifies a game .tiles sheet, even when it has no properties.
"""
from concurrent.futures import ThreadPoolExecutor
from functools import lru_cache
from hashlib import sha256
import json
from pathlib import Path
import struct
import tempfile
from threading import Lock

from PIL import Image
from editor_variants import SOURCES, enrich

from mapper_paths import DATA as ROOT, SHEETS, GAME, WORKSHOP
DEFINITIONS = GAME / "media/tile_definitions"
CACHE = ROOT / "build/asset-cache-v1"
# Prefer Tiles2x when a name occurs in both the overlay and regular packs.
PACKS = ("Tiles2x.pack", "B42ChunkCaching2x.pack", "Overlays2x.pack", "Clock2x.pack")
WIDTH, HEIGHT, COLUMNS = 128, 256, 8
_INDEX_LOCK = Lock()
_PREVIEW_LOCKS = [Lock() for _ in range(6)]
_CATEGORIES = (
    ("Roads", ("street_", "floors_exterior_street", "floors_overlay_street",
               "blends_street", "d_street", "ramps_")),
    ("Vegetation", ("vegetation_", "e_", "f_", "d_plants", "d_floorleaves",
                    "blends_grass", "d_generic", "farm_", "foraging_")),
    ("Terrain", ("blends_", "boulders_", "water_", "floors_exterior_natural")),
    ("Floors", ("floors_", "floor_", "rugs_")),
    ("Roofs", ("roofs_", "rooftop_", "walls_exterior_roofs", "ceilings_")),
    ("Doors", ("fixtures_doors",)),
    ("Windows", ("fixtures_windows",)),
    ("Walls", ("walls_",)),
    ("Fences", ("fencing_", "fixtures_railings")),
    ("Furniture", ("furniture_", "seating_", "desks_", "storage_", "office_")),
    ("Lighting", ("lighting_", "electricity_")),
    ("Appliances", ("appliances_", "radio_")),
    ("Fixtures", ("fixtures_",)),
    ("Signs", ("signs_", "advertising_", "papernotices_")),
    ("Buildings", ("location_", "carpentry_", "construction_", "crafted_",
                   "constructedobjects_", "crafting_")),
    ("Industry", ("industry_",)),
    ("Decorations", ("overlay_", "d_", "object_", "trash", "books", "clothing", "food")),
)
_LABELS = {
    "blends_natural_01": "Grass, soil and sand",
    "blends_natural_02": "Natural terrain 02",
    "blends_street_01": "Asphalt and road surfaces",
    "blends_grassoverlays_01": "Grass overlays",
    "floors_exterior_tilesandstone_01": "Exterior tile and stone",
    "floors_interior_tilesandwood_01": "Interior tile and wood",
    "street_trafficlines_01": "Road markings",
    "f_flowerbed_1": "Flower beds",
    "f_bushes_1": "Hedges and ornamental bushes",
    "f_bushes_2": "Bushes 02",
    "e_redmaple_1": "Red maple",
    "e_virginiapine_1": "Virginia pine",
    "e_yellowwood_1": "Yellowwood",
    "e_americanlinden_1": "American linden",
    "e_americanholly_1": "American holly",
    "e_canadianhemlock_1": "Canadian hemlock",
    "e_carolinasilverbell_1": "Carolina silverbell",
    "e_cockspurhawthorn_1": "Cockspur hawthorn",
    "e_dogwood_1": "Dogwood",
    "e_easternredbud_1": "Eastern redbud",
    "e_riverbirch_1": "River birch",
}


def _label(name):
    words = name.replace("&", " and ").replace("_", " ").split()
    if words[0] in ("d", "e", "f", "location"):
        words = words[1:]
    return _LABELS.get(name, " ".join(words).capitalize())


def _definitions(path):
    """Read tdef v1 records, including empty slots. Reject unsupported files."""
    with path.open("rb") as stream:
        def line():
            raw = stream.readline()
            if not raw.endswith(b"\n"):
                raise ValueError(f"Truncated string in {path.name}")
            return raw.rstrip(b"\r\n").decode("utf-8")

        def numbers(n):
            raw = stream.read(4*n)
            if len(raw) != n*4:
                raise ValueError(f"Truncated record in {path.name}")
            return struct.unpack(f"<{n}I", raw)

        if stream.read(4) != b"tdef" or numbers(1)[0] != 1:
            raise ValueError(f"Unsupported tile definition {path.name}")
        for _ in range(numbers(1)[0]):
            name = line()
            line()  # artwork filename
            _, _, _, count = numbers(4)
            props = {}
            for index in range(count):
                n = numbers(1)[0]
                if n:
                    props[str(index)] = {line(): line() for _ in range(n)}
            yield name, props
        if stream.read(1):
            raise ValueError(f"Trailing data in {path.name}")


def _inspect(path):
    # The extracted 2x sheets have eight columns, even when a source .tiles
    # record describes a differently shaped, untrimmed artist sheet.
    with Image.open(path) as im:
        if im.width != COLUMNS*WIDTH or im.height % HEIGHT:
            return None
        alpha = im.getchannel("A")
        bounds = {}
        for i in range(COLUMNS * (im.height//HEIGHT)):
            x, y = i % COLUMNS * WIDTH, i // COLUMNS * HEIGHT
            box = alpha.crop((x,y,x+WIDTH,y+HEIGHT)).getbbox()
            if box is not None:
                bounds[str(i)] = list(box)
        if not bounds:
            return None
        name = path.stem
        return dict(label=_label(name), category=next(
                    (k for k, prefixes in _CATEGORIES if name.startswith(prefixes)), "Other"),
                    width=im.width, height=im.height, tiles=[int(i) for i in bounds],
                    bounds=bounds, props={}, defined=False)


def _fingerprint(paths):
    digest = sha256(str(WORKSHOP).encode())
    for p in paths:
        info = p.stat()
        digest.update(f"{p.as_posix()} {info.st_size} {info.st_mtime_ns}\n".encode())
    return digest.hexdigest()


def _build(sheets, definitions):
    # Bound concurrent decoding of large RGBA sheets even on many-core PCs.
    with ThreadPoolExecutor(max_workers=4) as workers:
        rows = workers.map(_inspect, sheets.values())
        entries = {name: row for name, row in zip(sheets, rows) if row}
    for path in definitions:  # base tile definitions first, property patches last
        for name, props in _definitions(path):
            if name in entries:
                row = entries[name]
                if not path.name.endswith(".patch.tiles"):
                    row["defined"] = True
                for key, values in props.items():
                    if key in row["bounds"]:
                        row["props"].setdefault(key, {}).update(values)
    for name, row in entries.items():
        if sheets[name].parent.name=="Custom.pack":
            owner=sheets[name].with_suffix(".modid").read_text(encoding="utf8").strip()
            row.update(owner=owner,category="Custom")
            from atlas import definitions, inventory
            if owner in inventory()[0]["mods"]:
                for path in definitions(owner):
                    for sheet,props in _definitions(path):
                        if sheet==name:
                            row.update(defined=True,props=props)
    return enrich(entries)


def _atomic_save(path, writer):
    path.parent.mkdir(parents=True, exist_ok=True)
    with tempfile.NamedTemporaryFile(dir=path.parent, delete=False) as handle:
        tmp = Path(handle.name)
    try:
        writer(tmp)
        tmp.replace(path)
    finally:
        tmp.unlink(missing_ok=True)


@lru_cache(maxsize=1)
def _load():
    sheets = {}
    for pack in (*PACKS,"Custom.pack"):
        for path in sorted((SHEETS / pack).glob("*.png")):
            if path.resolve().is_relative_to(SHEETS.resolve()):
                sheets.setdefault(path.stem, path)
    definitions = sorted(DEFINITIONS.glob("*.tiles"),
                         key=lambda p: (p.name.endswith(".patch.tiles"), p.name))
    if not sheets or not definitions:
        raise FileNotFoundError("Missing mapping sheets or B42 definitions. See README.md.")
    if not CACHE.resolve().is_relative_to(ROOT):
        raise ValueError("External asset cache")
    custom=[p.with_suffix(".modid") for p in sheets.values() if p.parent.name=="Custom.pack"]
    key = _fingerprint([Path(__file__), *SOURCES, *sheets.values(), *definitions, *custom])
    path = CACHE / "index.json"
    try:
        saved = json.loads(path.read_bytes())
        if saved["key"] == key and set(saved["entries"]).issubset(sheets):
            return saved["entries"], sheets
    except (FileNotFoundError, KeyError, TypeError, ValueError):
        pass
    entries = _build(sheets,definitions)
    payload = json.dumps({"key":key, "entries":entries}, separators=(",",":")).encode()
    _atomic_save(path,lambda tmp: tmp.write_bytes(payload))
    return entries, sheets


def catalog():
    """Return the process-wide, read-only-by-convention JSON data for the browser."""
    with _INDEX_LOCK:
        return _load()[0]


def sheet_path(name):
    """Only allow exact indexed names. No client-provided path components."""
    if name not in catalog():
        raise KeyError(name)
    return _load()[1][name]


def thumbnail_path(name):
    """Lazily cache transparent 64×128 previews in the same eight-column layout."""
    src = sheet_path(name)
    key = _fingerprint([src])
    target = CACHE / f"{key}.png"
    with _PREVIEW_LOCKS[int(key[:2],16) % len(_PREVIEW_LOCKS)]:
        if not target.is_file():
            with Image.open(src) as im:
                # 2:1 box filter keeps texels in adjacent sprites separate.
                reduced = im.resize((im.width//2,im.height//2), Image.Resampling.BOX)
                _atomic_save(target,lambda tmp: reduced.save(tmp,"PNG",compress_level=2))
    return target


def add_custom(name, owner, content):
    """Install one mapping sheet in project space. The providing mod supplies game textures."""
    from io import BytesIO
    import re
    from atlas import definitions
    from editor_model import ensure, valid_tile
    ensure(re.fullmatch(r"[A-Za-z][A-Za-z0-9_-]{0,100}",name) and valid_tile(name+"_0"),
           "Use the tilesheet name from the tile definition.")
    ensure(any(sheet==name for path in definitions(owner) for sheet,_ in _definitions(path)),
           "The selected provider has no matching B42 sheet definition.")
    ensure(len(content)<=16*1024*1024,"PNG exceeds 16 MiB")
    with Image.open(BytesIO(content)) as source:
        ensure(source.format=="PNG" and source.width==1024 and source.height%256==0
               and source.height<=16384,"Use a 1024-pixel-wide PNG with 256-pixel rows.")
        img=source.convert("RGBA")
        ensure(img.getchannel("A").getbbox(), "Empty mapping sheet")
    with _INDEX_LOCK:
        folder=SHEETS/"Custom.pack"
        ensure(folder.resolve()==folder and not folder.is_symlink() and not folder.is_junction(),"Unsafe local folder")
        ensure(name.lower() not in {k.lower() for k in _load()[1]},"Sheet already exists")
        folder.mkdir(exist_ok=True)
        path=folder/(name+".png")
        ensure(not path.exists() and not path.with_suffix(".modid").exists(), "Sheet already registered")
        _atomic_save(path.with_suffix(".modid"),lambda p:p.write_text(owner,encoding="utf8"))
        _atomic_save(path,lambda p:img.save(p,format="PNG"))
        _load.cache_clear()
        import editor_interchange
        editor_interchange._sheets.cache_clear()
        editor_interchange._sheet.cache_clear()
    return {"name":name,"owner":owner}
