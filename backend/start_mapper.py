# SPDX-License-Identifier: MPL-2.0
"""Isolated Python entry point for the local launcher and its setup wizard."""
import json
import os
from pathlib import Path
import runpy
import subprocess
import sys
import tempfile

# Isolated Python omits the script directory from its module search path.
BACKEND = Path(__file__).resolve().parent
sys.path.insert(0, str(BACKEND))

from mapper_config import Locations, read, save
from setup_tools import check_tools, prepare


def runtime_check():
    from PIL import Image, ImageDraw, ImageFont, __version__
    if __version__ != "13.0.0" or not Path(Image.__file__).resolve().is_relative_to(Path(sys.executable).parent):
        raise ValueError("The private runtime needs its own copy of Pillow 13.0.0.")


def writable(directory):
    directory.mkdir(parents=True, exist_ok=True)
    if directory.resolve() != directory:
        raise ValueError("Choose folders without filesystem redirects.")
    with tempfile.TemporaryFile(dir=directory):
        pass


def configure(request, progress):
    locations = Locations.parse(request["paths"])
    locations.check_game()
    if locations.runtime != Path(sys.executable).resolve().parent:
        raise ValueError("The selected runtime does not match the installation path.")
    runtime_check()
    progress("Checking the working folder…")
    writable(locations.data)
    for name in ("build","projects"):
        if (locations.data/name).exists():
            writable(locations.data/name)
    def selection(name):
        return Path(request[name]) if request.get(name) else None
    prepare(tools=locations.tools, suite_zip=selection("suiteZip"), tiles_zip=selection("tilesZip"),
            cli=selection("cli"), download_cli=request.get("downloadCli") is True, progress=progress)
    check_tools(locations.tools)
    # WorldEd writes portable settings here at export time.
    writable(locations.tools/"PZMappingTools/settings")
    progress("Saving local folder choices…")
    save(locations)


def check_installation():
    locations = read()
    if locations.runtime != Path(sys.executable).resolve().parent:
        raise ValueError("Reopen setup to select a working runtime.")
    runtime_check()
    locations.check_game()
    check_tools(locations.tools)
    if not locations.data.is_dir():
        raise ValueError("The working folder is missing. Choose it again in setup.")


def main():
    # The interactive launcher always uses the file in the app root, even if
    # invoked from a development shell configured for a disposable test store.
    os.environ.pop("ZM_CONFIG_FILE", None)
    mode, = sys.argv[1:]
    if mode in ("--configure","--check"):
        sys.stdout.reconfigure(encoding="utf-8", errors="replace")
        try:
            if mode == "--configure":
                request = json.loads(sys.stdin.buffer.read(65536))
                configure(request, lambda line: print(line, flush=True))
            else:
                check_installation()
        except (ValueError, OSError, KeyError, ImportError, RuntimeError) as exc:
            print(str(exc), flush=True)
            return 1
        return 0
    if mode == "--alder":
        loc = read()
        profile = loc.data/"test-environment/AlderRest"
        if not (profile/"mods/ZM_AlderRest/42/mod.info").is_file():
            print("The Alder Rest profile has not been staged in your working folder. See README.md.")
            return 1
        return subprocess.call([loc.game/"ProjectZomboid64.exe", f"-cachedir={profile}",
                                "-nosteam", "-modfolders", "mods"], cwd=loc.game)
    if mode == "--browser":
        sys.argv = ["mapper.py"]
        runpy.run_path(str(BACKEND/"mapper.py"), run_name="__main__")
    elif mode in ("--desktop", "--smoke", "--window-smoke"):
        sys.argv = ["desktop.py"] + ([] if mode == "--desktop" else [mode])
        runpy.run_path(str(BACKEND/"desktop.py"), run_name="__main__")
    else:
        return 2
    return 0


if __name__ == "__main__":
    sys.exit(main())
