# SPDX-License-Identifier: MPL-2.0
"""Reproduce installation fingerprints from local, pinned release packages.

Run python -B desktop/package_hashes.py PATH using a directory containing the
mapping ZIP, Windows Python ZIP and Pillow wheel. No package code runs here.
"""
import argparse
import hashlib
from pathlib import Path
import re
import sys
from zipfile import ZipFile

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "backend"))
from setup_tools import ARCHIVES, COMPILER_DIRS, tree_hash


def checksums(path, expected, folders=None):
    with path.open("rb") as stream:
        if hashlib.file_digest(stream, "sha256").hexdigest() != expected:
            raise ValueError(f"Incorrect archive fingerprint for {path.name}")
        stream.seek(0)
        with ZipFile(stream) as archive:
            results = {}
            for item in archive.infolist():
                name = item.filename
                if item.is_dir() or (folders and name.split("/", 1)[0] not in folders):
                    continue
                with archive.open(item) as source:
                    results[name] = hashlib.file_digest(source, "sha256").hexdigest()
            return results


def runtime_fingerprint(directory):
    source = (ROOT / "desktop/PortablePython.cs").read_text(encoding="utf-8")
    pins = dict(re.findall(r'const string (\w+) = "([^"]+)";', source))
    runtime = {}
    for name in ("Python", "Pillow"):
        files = checksums(directory / pins[name + "File"], pins[name + "Hash"])
        if runtime.keys() & files.keys():
            raise ValueError("Overlapping Python and Pillow packages.")
        runtime.update(files)
    runtime["versions.json"] = hashlib.sha256(b'{"python":"3.14.11","pillow":"13.0.0"}').hexdigest()
    return tree_hash(runtime)


def compiler_fingerprint(directory):
    name, (_, sha) = next(entry for entry in ARCHIVES.items() if entry[1][0] == "PZMappingTools")
    return tree_hash(checksums(directory / name, sha, COMPILER_DIRS))


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("directory", type=Path)
    root = parser.parse_args().directory
    print("COMPILER_SHA", compiler_fingerprint(root))
    print("RuntimeHash", runtime_fingerprint(root))
