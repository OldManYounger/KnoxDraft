# SPDX-License-Identifier: MPL-2.0
"""Private per-installation choices. No registry, profile or Steam library discovery."""
from dataclasses import dataclass
import json
import os
from pathlib import Path
import tempfile

ROOT = Path(__file__).resolve().parents[1]
CONFIG = ROOT / "mapper.local.json"
LUA_DIR = ROOT / "lua"
BUNDLED = ROOT / "build/desktop/runtime"


def direct(value, label):
    if not isinstance(value, str) or not value.strip():
        raise ValueError(f"Choose a {label} folder.")
    path = Path(value)
    if (not path.is_absolute() or path.drive.startswith("\\\\") or ".." in path.parts
            or path == path.parent or path.resolve() != path or path.is_symlink() or path.is_junction()
            or (path.exists() and not path.is_dir())):
        raise ValueError(f"Choose a local {label} folder without links or redirects.")
    return path


def overlap(a, b):
    return a.is_relative_to(b) or b.is_relative_to(a)


@dataclass(frozen=True)
class Locations:
    game: Path
    tools: Path
    data: Path
    workshop: Path | None
    bundled: bool

    @property
    def runtime(self):
        return BUNDLED if self.bundled else self.tools / "MapperRuntime"

    @classmethod
    def parse(cls, doc):
        if (not isinstance(doc, dict) or set(doc) != {"game","tools","data","workshop","bundled","version"}
                or doc["version"] != 1 or type(doc["bundled"]) is not bool):
            raise ValueError("Invalid mapper settings. Reopen Setup KnoxDraft.cmd.")
        game = direct(doc["game"], "Project Zomboid")
        tools = direct(doc["tools"], "dependencies")
        data = direct(doc["data"], "working")
        workshop = direct(doc["workshop"], "Workshop") if doc["workshop"] is not None else None
        if workshop and (not workshop.is_dir() or workshop.name != "108600"):
            raise ValueError("Choose Project Zomboid's 108600 Workshop folder or leave it blank.")
        for source in (game, workshop):
            if source and (overlap(source, tools) or overlap(source, data) or ROOT.is_relative_to(source)):
                raise ValueError("Keep the app, working folder and dependencies separate from the game and Workshop.")
        # A portable install may keep tools beside projects, never inside a writable store.
        if (tools == data or data.is_relative_to(tools) or ROOT.is_relative_to(tools)
                or any(overlap(tools, data/name) for name in ("projects","build","test-environment","dist"))
                or any(overlap(tools, ROOT/name) for name in ("build/desktop","backend","frontend","lua",".git"))):
            raise ValueError("Use a dedicated dependencies folder separate from projects, builds and app files.")
        for name in ("projects", "build", "test-environment", "dist"):
            direct(str(data/name), name)
        return cls(game, tools, data, workshop, doc["bundled"])

    def check_game(self):
        for name in ("ProjectZomboid64.exe", "media/tile_definitions/newtiledefinitions.tiles",
                     "media/maps/Muldraugh, KY/objects.lua", "media/maps/Muldraugh, KY/pyramid.zip"):
            file = self.game / name
            if not file.is_file() or not file.resolve().is_relative_to(self.game):
                raise ValueError(f"Choose the installed Build 42 game folder. Missing or redirected {name}.")

    def as_dict(self):
        return dict(version=1, game=str(self.game), tools=str(self.tools), data=str(self.data),
                    workshop=str(self.workshop) if self.workshop else None, bundled=self.bundled)


def read(path=CONFIG):
    if not path.is_file():
        raise ValueError("First launch requires setup. Open Setup KnoxDraft.cmd to choose folders.")
    if path.resolve() != path or path.stat().st_size > 32768:
        raise ValueError("Invalid local configuration file.")
    return Locations.parse(json.loads(path.read_text(encoding="utf-8-sig")))


def save(locations, path=CONFIG):
    if path.is_symlink() or path.resolve() != path:
        raise ValueError("Invalid local configuration path.")
    with tempfile.NamedTemporaryFile(mode="w", encoding="utf-8", dir=path.parent, delete=False) as f:
        tmp = Path(f.name)
        try:
            json.dump(locations.as_dict(), f, indent=2, ensure_ascii=False)
            f.flush()
            os.fsync(f.fileno())
        except Exception:
            f.close()
            tmp.unlink(missing_ok=True)
            raise
    try:
        os.replace(tmp, path)
    finally:
        tmp.unlink(missing_ok=True)
