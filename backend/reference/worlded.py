# SPDX-License-Identifier: MPL-2.0
"""Build a one-cell native B42 reference export using the external WorldEd CLI.

Run with --compile to invoke the pinned CLI. Without it only editable inputs
and portable settings are prepared. Outputs are isolated by run so the CLI
can never count an old header as a successful conversion.
"""
from __future__ import annotations

import argparse
from contextlib import contextmanager
import shutil
import json
import struct
import subprocess
import tempfile
from pathlib import Path
from xml.etree import ElementTree as ET

from PIL import Image, ImageDraw


if __name__ == "__main__":
    import sys
    sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from mapper_paths import ROOT, GAME, SUITE, TILES
from setup_tools import COMPILER_DIRS, compiler_environment, verify_compiler
CLI = SUITE / "bin" / "PZWorldEd_cli.exe"
SPEC = json.loads((ROOT / "test-projects/alder-rest.json").read_text(encoding="utf-8"))
CELL = tuple(SPEC["cell"])
# Three northwest padding squares compensate for WorldEd's upper-floor projection.
LOT_OFFSET = tuple(i - 3 for i in SPEC["house"][:2])


@contextmanager
def private_compiler(game: Path):
    """Run the verified compiler with job-local settings, independent of interactive WorldEd."""
    verify_compiler(CLI)
    with tempfile.TemporaryDirectory(dir=SUITE.parent, prefix=".knoxdraft-compiler-") as name:
        folder = Path(name)
        if folder.resolve() != folder:
            raise ValueError("Unsafe temporary compiler folder.")
        for directory in COMPILER_DIRS:
            shutil.copytree(SUITE/directory, folder/directory, symlinks=True)
        _configure(game, folder)
        binary = folder / CLI.relative_to(SUITE)
        verify_compiler(binary)
        yield binary, compiler_environment()


def _configure(game: Path, folder: Path) -> None:
    config = SUITE / "config"
    paths = {
        "ConfigDirectory": config,
        "TilesDirectory": TILES,
        "ProjectZomboidDirectory": game,
    }
    for path in [config / "Rules.txt", config / "Blends.txt", config / "MapBaseXML.txt",
                 TILES / "2x" / "Tiles2x.pack" / "blends_natural_01.png",
                 game / "media" / "tile_definitions" / "newtiledefinitions.tiles"]:
        if not path.is_file():
            raise FileNotFoundError(path)
    settings = folder / "settings" / "PZTools.ini"
    settings.parent.mkdir(exist_ok=True)
    from configparser import RawConfigParser
    ini = RawConfigParser()
    ini.optionxform = str
    for section in ("%General", "Paths"):
        if not ini.has_section(section):
            ini.add_section(section)
    ini.set("%General", "SettingsSchema", "2")
    for key, value in paths.items():
        ini.set("Paths", key, value.resolve().as_posix())
    with settings.open("x", encoding="utf-8") as handle:
        ini.write(handle, space_around_delimiters=False)


def images(folder: Path) -> None:
    # RGB codes are from the supplied 20261119d config/Rules.txt.
    terrain = Image.new("RGB", (256, 256), (117, 117, 47))
    y, size = SPEC["road"]
    ImageDraw.Draw(terrain).rectangle((0, y, 255, y+size-1), fill=(100, 100, 100))
    terrain.save(folder / "terrain.bmp")
    Image.new("RGB", terrain.size).save(folder / "terrain_veg.bmp")
    # One red-channel sample per 8x8 chunk. Keep the test house quiet.
    heat = Image.new("RGB", (32, 32), (12, 0, 0))
    ImageDraw.Draw(heat).rectangle((2, 2, 29, 29), fill=(0, 0, 0))
    heat.save(folder / "zombies.bmp")


def project(folder: Path, lot: Path | None, game: Path) -> Path:
    images(folder)
    for subfolder in ("tmx", "lots"):
        (folder / subfolder).mkdir()
    world = ET.Element("world", version="1.0", width="1", height="1", cellFormat="native-256")
    convert = ET.SubElement(world, "BMPToTMX")
    ET.SubElement(convert, "tmxexportdir", path=(folder / "tmx").as_posix())
    for tag in ("rulesfile", "blendsfile", "mapbasefile"):
        ET.SubElement(convert, tag, path="")
    for tag in ("assign-maps-to-world", "compress", "copy-pixels"):
        ET.SubElement(convert, tag, checked="true")
    for tag in ("warn-unknown-colors", "update-existing"):
        ET.SubElement(convert, tag, checked="false")
    export = ET.SubElement(world, "GenerateLots")
    ET.SubElement(export, "exportdir", path=(folder / "lots").as_posix())
    ET.SubElement(export, "ZombieSpawnMap", path=(folder / "zombies.bmp").as_posix())
    tile_defs = game.resolve() / "media" / "tile_definitions"
    ET.SubElement(export, "TileDefFolder", path=tile_defs.as_posix())
    ET.SubElement(export, "worldOrigin", origin=f"{CELL[0]},{CELL[1]}")
    ET.SubElement(export, "numberOfThreads", count="1")
    ET.SubElement(world, "bmp", path="terrain.bmp", x="0", y="0", width="1", height="1")
    cell = ET.SubElement(world, "cell", x="0", y="0", map="")
    if lot:
        lot = lot.resolve(strict=True)
        root = ET.parse(lot).getroot()
        if root.tag != "map":
            raise ValueError(f"Expected a TMX overlay, got {lot.name}")
        width, height = int(root.attrib["width"]), int(root.attrib["height"])
        x, y = LOT_OFFSET
        if not (0 < width <= 256 - x and 0 < height <= 256 - y):
            raise ValueError("Overlay extends beyond the test cell")
        ET.SubElement(cell, "lot", x=str(x), y=str(y), level="0", width=str(width),
                      height=str(height), map=lot.as_posix())
    pzw = folder / "reference.pzw"
    ET.indent(world)
    ET.ElementTree(world).write(pzw, encoding="utf-8", xml_declaration=True)
    return pzw


def compile_map(pzw: Path, timeout: int, game=GAME) -> None:
    lots = pzw.parent / "lots"
    if any(lots.iterdir()):
        raise ValueError("Refusing to use a populated export directory")
    log = pzw.with_suffix(".log")
    with private_compiler(game) as (exe, env), log.open("wb") as handle:
        result = subprocess.run([str(exe), f"--generate-map={pzw.as_posix()}"],
                                stdout=handle, stderr=subprocess.STDOUT,
                                cwd=exe.parent, env=env, timeout=timeout,
                                creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0))
    if result.returncode:
        raise RuntimeError(f"WorldEd exited with {result.returncode}. See {log}")
    if "Generate Lots wrote 1 of 1 cells" not in log.read_text(encoding="utf-8", errors="replace"):
        raise RuntimeError(f"WorldEd did not confirm the complete export. See {log}")
    base = f"{CELL[0]}_{CELL[1]}"
    for filename, magic in [(f"{base}.lotheader", b"LOTH"),
                            (f"world_{base}.lotpack", b"LOTP"),
                            (f"chunkdata_{base}.bin", None)]:
        path = lots / filename
        if not path.is_file() or path.stat().st_size < 8:
            raise RuntimeError(f"Missing or incomplete {path}. See {log}")
        with path.open("rb") as handle:
            tag, version = struct.unpack("<4sI", handle.read(8))
            if magic and tag != magic:
                raise ValueError(f"Unexpected header {tag!r} in {filename}")
        print(filename, path.stat().st_size, "bytes", f"version={version}" if magic else "")
    if len(list(lots.glob("*.lotheader"))) != 1:
        raise RuntimeError("A single native 256 cell was expected")
    print("Lots:", lots)


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--game", type=Path, default=GAME)
    parser.add_argument("--lot", type=Path, help="TMX lot at (116,116), room starts at (119,119)")
    parser.add_argument("--compile", action="store_true", help="Run the pinned WorldEd CLI")
    parser.add_argument("--timeout", type=int, default=180, help="Compiler timeout in seconds")
    args = parser.parse_args()
    staging = ROOT / "build" / "worlded"
    staging.mkdir(exist_ok=True, parents=True)
    folder = Path(tempfile.mkdtemp(prefix="reference-", dir=staging))
    pzw = project(folder, args.lot, args.game)
    print("Project:", pzw, flush=True)
    if args.compile:
        compile_map(pzw, args.timeout, args.game)


if __name__ == "__main__":
    main()
