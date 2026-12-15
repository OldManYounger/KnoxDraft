# SPDX-License-Identifier: MPL-2.0
"""Install pinned mapping tools at an explicitly chosen location. Standard library only."""
import argparse
from contextlib import ExitStack
from hashlib import file_digest, sha256
import os
from pathlib import Path, PureWindowsPath
import shutil
import stat
from tempfile import TemporaryDirectory
import urllib.request
from zipfile import BadZipFile, ZipFile


ARCHIVES = {
    "PZ_Mapping_Tools_build20261119d.zip": ("PZMappingTools", "fa72509b0405a9fe85d75d972cffa106b8fcf567668feafc8c55293fc23d99b9"),
    "tilesheets_42.22.zip": ("Tiles", "88b583e2862cdc5e842673b874765090ee453b6356c2b9943aa0041bbbcfe3e4"),
}
URL = "https://github.com/spytheeuclidean-a11y/knoxmap/releases/download/worlded-cli-20260909f/PZWorldEd_cli.exe"
SHA = "dbae186f1f1f541decd123604ec9fc822d930f8f7c1ec8b17c1b89874628f3e2"
CLI = "bin/PZWorldEd_cli.exe"
REQUIRED = {
    "PZMappingTools": (
        "bin/PZWorldEd.exe", "bin/worlded.dll", "bin/tiled.dll", "bin/Qt5Core.dll",
        "bin/Qt5Gui.dll", "bin/Qt5Widgets.dll", "bin/platforms/qwindows.dll",
        "config/Rules.txt", "config/Blends.txt", "config/MapBaseXML.txt",
        "config/BuildingTiles.txt", "config/Fences.txt", "config/Roads.txt",
        "config/BuildingFurniture.txt",
    ),
    "Tiles": (
        "2x/Tiles2x.pack/blends_natural_01.png", "2x/Overlays2x.pack/appliances_01.png",
        "2x/Clock2x.pack/animated_clock_01.png", "2x/B42ChunkCaching2x.pack/ramps_01.png",
    ),
}
MIB = 1024 * 1024
MAX_CLI = 16 * MIB


def _reserved(path):
    # os.path.isreserved was introduced in Windows Python 3.13.
    if hasattr(os.path, "isreserved"):
        return os.path.isreserved(path)
    return PureWindowsPath(path).is_reserved()


def _local(path: Path) -> Path:
    path = Path(path)
    if (not path.is_absolute() or path.drive.startswith("\\\\") or ".." in path.parts
            or _reserved(path) or path.is_symlink() or path.is_junction() or path.resolve() != path):
        raise ValueError(f"Choose a direct, absolute local path without redirects: {path}")
    return path


def _check_folder(folder: Path):
    _local(folder)
    if folder.name == "PZMappingTools":
        # WorldEd writes only the local settings file during export.
        _local(folder / "settings" / "PZTools.ini")
    for name in REQUIRED[folder.name]:
        file = _local(folder / name)
        if not file.is_file() or not file.stat().st_size:
            raise ValueError(f"Missing or incomplete {file}. Choose a complete installation or a new tools folder.")


def _check_cli(path: Path):
    if not _local(path).is_file():
        raise ValueError(f"Missing WorldEd CLI at {path}. Run setup to supply it.")
    with path.open("rb") as stream:
        if path.stat().st_size > MAX_CLI or file_digest(stream, "sha256").hexdigest() != SHA:
            raise ValueError(f"Incorrect WorldEd CLI fingerprint at {path}. Choose an empty tools folder.")


def check_tools(tools: Path) -> None:
    """Check an existing install without modifying it, running it or using the network."""
    tools = _local(tools)
    for folder in REQUIRED:
        _check_folder(tools / folder)
    _check_cli(tools / "PZMappingTools" / CLI)


def _inspect(archive: ZipFile, name: str) -> int:
    size = 0
    seen = set()
    for entry in archive.infolist():
        # Reject names that Windows or zipfile would silently reinterpret.
        path = entry.filename.removesuffix("/")
        parts = path.split("/")
        kind = stat.S_IFMT(entry.external_attr >> 16)
        if (entry.orig_filename != entry.filename or path.casefold() in seen
                or any(not part or part.endswith((".", " ")) or _reserved(part)
                       or any(char in '<>:"\\|?*\x00' or ord(char) < 32 for char in part)
                       for part in parts)
                or kind not in (0, stat.S_IFDIR if entry.is_dir() else stat.S_IFREG)
                or entry.external_attr & stat.FILE_ATTRIBUTE_REPARSE_POINT
                or entry.flag_bits & 1):
            raise ValueError(f"Unsafe entry in {name}: {entry.filename!r}")
        seen.add(path.casefold())
        size += entry.file_size
        if len(seen) > 4096 or size > 1024 * MIB:
            raise ValueError(f"Unexpected archive size for {name}")
    if any(required.casefold() not in seen for required in REQUIRED[name]):
        raise ValueError(f"Missing required files in {name} archive")
    return size


def _extract(archive: ZipFile, folder: Path):
    folder.mkdir()
    for entry in archive.infolist():
        dest = folder / entry.filename
        if entry.is_dir():
            dest.mkdir(parents=True, exist_ok=True)
        else:
            dest.parent.mkdir(parents=True, exist_ok=True)
            with archive.open(entry) as source, dest.open("xb") as out:
                shutil.copyfileobj(source, out, length=MIB)
    _check_folder(folder)


def _read_cli(source, download, progress):
    if source is not None:
        progress("Verifying the selected WorldEd CLI...")
        stream = _local(source).open("rb")
    elif download is True:
        progress("Downloading the pinned WorldEd CLI from GitHub...")
        stream = urllib.request.urlopen(URL, timeout=60)
    else:
        raise ValueError("Select PZWorldEd_cli.exe or allow the WorldEd CLI download.")
    with stream:
        data = stream.read(MAX_CLI + 1)
    if len(data) > MAX_CLI or sha256(data).hexdigest() != SHA:
        raise ValueError("WorldEd CLI failed SHA-256 verification. Nothing was installed.")
    return data


def _publish(moves):
    """Publish complete folders only, rolling back earlier renames on failure."""
    done = []
    try:
        for src, dest in moves:
            _local(dest)
            if os.path.lexists(dest):
                raise FileExistsError(f"Cannot overwrite {dest}")
            # On Windows rename refuses to replace a destination created concurrently.
            src.rename(dest)
            done.append((src, dest))
    except (OSError, ValueError):
        for src, dest in reversed(done):
            dest.rename(src)
        raise


def prepare(*, tools: Path, suite_zip: Path | None = None, tiles_zip: Path | None = None,
            cli: Path | None = None, download_cli: bool = False, progress=print) -> None:
    """Reuse complete folders, installing missing components only after explicit selection."""
    tools = _local(tools)
    if cli is not None and download_cli:
        raise ValueError("Choose either a local WorldEd CLI or the download option.")
    if tools == tools.parent or tools.is_file():
        raise ValueError("Choose a tools folder, not a drive root or a file.")
    inputs = {"PZMappingTools": suite_zip, "Tiles": tiles_zip}
    archives = {}
    amount = 0
    target_cli = tools / "PZMappingTools" / CLI
    try:
        with ExitStack() as stack:
            for filename, (name, digest) in ARCHIVES.items():
                if os.path.lexists(tools / name):
                    _check_folder(tools / name)
                    continue
                if inputs[name] is None:
                    raise ValueError(f"Select {filename} or choose an existing tools installation.")
                progress(f"Verifying {filename}...")
                # Hash and unpack the same open file even if the selected path changes.
                stream = stack.enter_context(_local(inputs[name]).open("rb"))
                if file_digest(stream, "sha256").hexdigest() != digest:
                    raise ValueError(f"Expected {filename}. The selected archive failed SHA-256 verification.")
                stream.seek(0)
                archive = stack.enter_context(ZipFile(stream))
                amount += _inspect(archive, name)
                archives[name] = archive

            need_cli = not os.path.lexists(target_cli)
            if not need_cli:
                _check_cli(target_cli)
            if not archives and not need_cli:
                progress("Existing mapping tools and tiles verified.")
                return

            parent = tools
            while not parent.exists():
                if parent == parent.parent:
                    raise ValueError(f"The drive for {tools} is unavailable.")
                parent = parent.parent
            needed = amount + (MAX_CLI if need_cli else 0) + 8 * MIB
            if not parent.is_dir() or shutil.disk_usage(parent).free < needed:
                raise ValueError(f"Choose a tools location with at least {(needed+MIB-1)//MIB} MiB free.")
            data = _read_cli(cli, download_cli, progress) if need_cli else None
            tools.mkdir(parents=True, exist_ok=True)
            with TemporaryDirectory(prefix=".mapper-setup-", dir=tools) as temp:
                stage = Path(temp)
                moves = []
                for name, archive in archives.items():
                    progress(f"Extracting {name}...")
                    _extract(archive, stage / name)
                    moves.append((stage / name, tools / name))
                if data:
                    inside = "PZMappingTools" in archives
                    candidate = stage / "PZMappingTools" / CLI if inside else stage / "PZWorldEd_cli.exe"
                    with candidate.open("xb") as out:
                        out.write(data)
                    _check_cli(candidate)
                    if not inside:
                        moves.append((candidate, target_cli))
                _publish(moves)
    except BadZipFile as exc:
        raise ValueError(f"Corrupt mapping archive: {exc}") from exc
    progress("Mapping tools, tiles and WorldEd CLI verified.")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--tools", type=Path, required=True, help="Absolute mapping tools directory")
    parser.add_argument("--suite-zip", type=Path, help=next(iter(ARCHIVES)))
    parser.add_argument("--tiles-zip", type=Path, help=list(ARCHIVES)[1])
    parser.add_argument("--check", action="store_true", help="Validate an existing installation only")
    source = parser.add_mutually_exclusive_group()
    source.add_argument("--cli", type=Path, help="Absolute path to the pinned PZWorldEd_cli.exe")
    source.add_argument("--download-cli", action="store_true", help="Allow a one-time GitHub CLI download")
    args = parser.parse_args()
    try:
        if args.check:
            check_tools(args.tools)
            print("Mapping tools verified.")
        else:
            prepare(tools=args.tools, suite_zip=args.suite_zip, tiles_zip=args.tiles_zip,
                    cli=args.cli, download_cli=args.download_cli)
    except (OSError, ValueError) as exc:
        parser.exit(1, f"Setup failed. {exc}\n")


if __name__ == "__main__":
    main()
