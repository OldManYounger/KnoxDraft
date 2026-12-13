# SPDX-License-Identifier: MPL-2.0
"""Build the local Windows desktop launcher without downloading any packages."""
import hashlib
import json
import os
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile
from zipfile import ZipFile, ZIP_DEFLATED

from PIL import Image, ImageDraw, __version__ as pillow_version

ROOT = Path(__file__).resolve().parents[1]
DEST = ROOT/"build"/"desktop"


def runtime(folder):
    """Bundle CPython, standard libraries and Pillow only. Disable site and user imports."""
    python = Path(sys.base_prefix)
    tag = f"python{sys.version_info.major}{sys.version_info.minor}"
    folder.mkdir()
    (folder/"DLLs").mkdir()
    for name in ("pythonw.exe", "python.exe", tag+".dll", "python3.dll",
                 "vcruntime140.dll","vcruntime140_1.dll","LICENSE.txt"):
        shutil.copyfile(python/name, folder/name)
    for dll in (python/"DLLs").iterdir():
        if dll.suffix.lower() in (".pyd",".dll") and not dll.stem.startswith(
                ("_test","_ctypes_test","_tkinter","tcl","tk8")):
            shutil.copyfile(dll,folder/"DLLs"/dll.name)
    skip = {"site-packages","test","tests","__pycache__","ensurepip","tkinter","idlelib","venv"}
    with ZipFile(folder/(tag+".zip"),"w",ZIP_DEFLATED) as lib:
        for parent, dirs, names in os.walk(python/"Lib"):
            dirs[:] = sorted(set(dirs)-skip)
            for name in sorted(names):
                if name.endswith(".py"):
                    src = Path(parent)/name
                    lib.write(src,src.relative_to(python/"Lib"))
    package = Path(Image.__file__).resolve().parent
    shutil.copytree(package,folder/"PIL",ignore=shutil.ignore_patterns("__pycache__","*.pyc"))
    info = package.parent/f"pillow-{pillow_version}.dist-info"
    shutil.copytree(info/"licenses",folder/"pillow-licenses")
    (folder/(tag+"._pth")).write_text(f"{tag}.zip\nDLLs\n.\n",encoding="ascii")
    # Bind this runtime to the exact interpreter and Pillow versions it contains.
    manifest = dict(python=sys.version.split()[0],pillow=pillow_version)
    (folder/"versions.json").write_text(json.dumps(manifest))
    subprocess.run([folder/"python.exe","-I","-B","-c",
        "import ctypes, http.server, ssl, zipfile, PIL.Image, PIL.ImageFont, PIL.ImageDraw"],check=True)


def icon(path):
    # Reuse the four vector paths of frontend/mark.svg for the Explorer icon.
    im = Image.new("RGBA",(320,320))
    d = ImageDraw.Draw(im)
    for color, points in [
        ("#259786",[(1,25),(20,35),(39,25),(39,30),(20,40),(1,30)]),
        ("#42c8ad",[(1,17),(20,27),(39,17),(39,22),(20,32),(1,22)]),
        ("#76f2ce",[(1,13),(20,2),(39,13),(20,24)]),
        ("#186f61",[(10,13),(19,7),(17,11),(24,15),(29,14),(21,19)])]:
        d.polygon([(x*8,y*8) for x,y in points],fill=color)
    im.save(path,sizes=[(n,n) for n in (16,24,32,48,64,128,256)])


def main():
    if sys.platform!="win32" or sys.version_info[:2]!=(3,12):
        raise SystemExit("Build using Windows CPython 3.12 x64 and the pinned Pillow release.")
    compiler = Path(os.environ["SystemRoot"])/"Microsoft.NET/Framework64/v4.0.30319/csc.exe"
    if not compiler.is_file():
        raise SystemExit(f"Missing .NET Framework compiler at {compiler}")
    if DEST.resolve()!=DEST:
        raise SystemExit("Desktop folder cannot be a filesystem redirect.")
    DEST.mkdir(exist_ok=True,parents=True)
    exe = DEST/"KnoxDraft.exe"
    target = DEST/"runtime"
    with tempfile.TemporaryDirectory(dir=DEST) as temp:
        stage = Path(temp)
        if not target.exists():
            runtime(stage/"runtime")
            (stage/"runtime").rename(target)
        elif target.resolve()!=target or json.loads((target/"versions.json").read_bytes()) != {
                "python":sys.version.split()[0],"pillow":pillow_version}:
            raise SystemExit("Existing desktop runtime differs. Move build/desktop aside and rebuild.")
        icon(stage/"mapper.ico")
        subprocess.run([compiler,"/nologo","/target:winexe","/platform:x64","/optimize+",
                        "/reference:System.Windows.Forms.dll","/reference:System.Drawing.dll",
                        "/reference:System.Web.Extensions.dll","/reference:System.IO.Compression.dll",
                        "/reference:System.IO.Compression.FileSystem.dll",f"/out:{stage/exe.name}",
                        f"/win32icon:{stage/'mapper.ico'}",ROOT/"desktop/Launcher.cs",
                        ROOT/"desktop/SetupWindow.cs",ROOT/"desktop/PortablePython.cs"],check=True)
        (stage/exe.name).replace(exe)
    print(exe)
    print("Launcher SHA-256",hashlib.sha256(exe.read_bytes()).hexdigest())


if __name__ == "__main__":
    main()
