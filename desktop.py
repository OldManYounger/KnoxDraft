# SPDX-License-Identifier: MPL-2.0
"""One loopback editor and one isolated Edge app window per desktop session."""
from contextlib import contextmanager
import ctypes as ct
from ctypes import wintypes as win
import http.client
import json
import os
from pathlib import Path
import subprocess
import sys
import tempfile
import threading
import time
import traceback
from uuid import UUID, uuid4

ROOT = Path(__file__).resolve().parent
APP = ROOT/"build"/"desktop"
APP_ID = "KnoxDraft.Local.Editor"
PORT = 5174
sys.path.insert(0,str(ROOT))


def edge_path():
    for env in ("ProgramFiles(x86)","ProgramFiles"):
        if os.environ.get(env):
            exe = Path(os.environ[env])/"Microsoft/Edge/Application/msedge.exe"
            if exe.is_file():
                return exe
    raise FileNotFoundError("Microsoft Edge is required to open the desktop editor.")


def edge_args(profile):
    if profile.resolve()!=profile:
        raise ValueError("Invalid desktop profile location.")
    return [str(edge_path()),f"--user-data-dir={profile}","--no-first-run",
            "--no-default-browser-check","--disable-background-mode",
            "--disable-features=msEdgeStartupBoost,msEdgeFirstRunExperience"]


@contextmanager
def lock_profile(profile):
    import msvcrt
    if profile.resolve()!=profile:
        raise ValueError("Invalid desktop profile location.")
    profile.mkdir(parents=True,exist_ok=True)
    with (profile/"desktop.lock").open("a+b") as f:
        f.seek(0)
        try:
            msvcrt.locking(f.fileno(),msvcrt.LK_NBLCK,1)
        except OSError as exc:
            raise RuntimeError("A desktop editor is already open. Use the existing window.") from exc
        try:
            yield
        finally:
            f.seek(0)
            msvcrt.locking(f.fileno(),msvcrt.LK_UNLCK,1)


@contextmanager
def serving(root,port):
    from mapper import EditorServer
    with EditorServer(port,root) as server:
        thread = threading.Thread(target=server.serve_forever,daemon=True)
        thread.start()
        try:
            yield server
        finally:
            server.shutdown()
            thread.join()


def identity(hwnd):
    """Set the taskbar identity and relaunch command on this Edge app window."""
    class Key(ct.Structure):
        _fields_ = [("guid",ct.c_byte*16),("pid",win.DWORD)]

    class Value(ct.Structure):
        _fields_ = [("type",ct.c_ushort),("reserved",ct.c_ushort*3),
                    ("text",ct.c_wchar_p),("padding",ct.c_void_p)]

    # IPropertyStore on the owned HWND. Windows copies each string on SetValue.
    iid = (ct.c_byte*16).from_buffer_copy(UUID("886D8EEB-8CF2-4446-8D02-CDBA1DBDCF99").bytes_le)
    fmt = (ct.c_byte*16).from_buffer_copy(UUID("9F4C2855-9F79-4B39-A8D0-E1D42DE1D5F3").bytes_le)
    store = ct.c_void_p()
    ct.oledll.ole32.CoInitialize(None)
    try:
        ct.oledll.shell32.SHGetPropertyStoreForWindow(win.HWND(hwnd),ct.byref(iid),ct.byref(store))
        vtable = ct.cast(store,ct.POINTER(ct.POINTER(ct.c_void_p))).contents
        release = ct.WINFUNCTYPE(win.ULONG,ct.c_void_p)(vtable[2])
        try:
            write = ct.WINFUNCTYPE(ct.HRESULT,ct.c_void_p,ct.POINTER(Key),ct.POINTER(Value))(vtable[6])
            commit = ct.WINFUNCTYPE(ct.HRESULT,ct.c_void_p)(vtable[7])
            exe = APP/"KnoxDraft.exe"
            for pid, value in ((2,f'"{exe}"'),(3,f"{exe},0"),(4,"KnoxDraft"),(5,APP_ID)):
                write(store,Key(fmt,pid),Value(type=31,text=value))
            commit(store)
        finally:
            release(store)
    finally:
        ct.windll.ole32.CoUninitialize()


def app_window(caption):
    """Find only this launcher's browser window, never another Edge session."""
    user = ct.windll.user32
    found = []

    @ct.WINFUNCTYPE(win.BOOL,win.HWND,win.LPARAM)
    def visit(handle, _):
        hwnd = win.HWND(handle)
        if user.IsWindowVisible(hwnd):
            title = ct.create_unicode_buffer(1024)
            user.GetWindowTextW(hwnd,title,len(title))
            if caption in title.value:
                found.append(handle)
                return False
        return True

    user.EnumWindows(visit,0)
    return found[0] if found else None


def window(server,profile,smoke=False):
    # Edge sometimes delegates to a different process and exits immediately.
    # The owned loopback port identifies this window throughout its lifetime.
    caption = f"KnoxDraft Desktop [{server.server_port}]"
    if smoke:
        caption += " test " + uuid4().hex
    class AppPage(server.RequestHandlerClass):
        def reply(self,content,mime="application/json",*args,**kwargs):
            if self.path=="/" and mime.startswith("text/html"):
                content = content.replace(b"<title>KnoxDraft</title>",
                                          f"<title>{caption}</title>".encode())
            return super().reply(content,mime,*args,**kwargs)
    server.RequestHandlerClass = AppPage
    proc = subprocess.Popen([*edge_args(profile),"--app="+server.url,"--window-size=1480,920"])
    handle = None
    deadline = time.monotonic()+45
    while time.monotonic()<deadline:
        handle = app_window(caption)
        if handle:
            break
        time.sleep(.2)
    if not handle:
        raise RuntimeError("Edge could not open the editor app. Close any previous desktop session and retry.")
    try:
        try:
            identity(handle)
        except OSError:
            if smoke:
                raise
            traceback.print_exc()
        if smoke:
            time.sleep(3)
    finally:
        if smoke and app_window(caption)==handle:
            ct.windll.user32.PostMessageW(win.HWND(handle),0x0010,0,0)  # WM_CLOSE
    # Other Edge profiles and background services must not keep the host alive.
    while ct.windll.user32.IsWindow(win.HWND(handle)):
        if smoke and time.monotonic()>deadline:
            raise TimeoutError("The disposable Edge window did not close.")
        time.sleep(.25)
    if smoke:
        proc.wait(timeout=15)


def smoke_test(server,profile,visible):
    import PIL
    from mapper_paths import LOCATIONS
    if not sys.flags.isolated or not Path(PIL.__file__).is_relative_to(LOCATIONS.runtime):
        raise RuntimeError("Smoke tests require the packaged Python and Pillow.")
    conn = http.client.HTTPConnection("127.0.0.1",server.server_port,timeout=30)

    def request(path, doc=None):
        if doc is None:
            conn.request("GET",path)
        else:
            conn.request("POST",path,json.dumps(doc).encode(),{"X-Mapper":server.app.key})
        response = conn.getresponse()
        data = response.read()
        if response.status!=200:
            raise RuntimeError(f"{path} returned HTTP {response.status}")
        return json.loads(data)

    key = "a"*32
    try:
        if request("/api/list"):
            raise RuntimeError("Smoke test project store must be empty.")
        doc = request("/api/starter")["project"]
        doc["name"] = "Desktop smoke test"
        request("/api/save?key="+key,doc)
        if request("/api/load?key="+key)!=doc:
            raise RuntimeError("Save/reopen mismatch.")
        if any(i["level"]=="error" for i in request("/api/validate",doc)):
            raise RuntimeError("Starter validation failed.")
    finally:
        conn.close()
    report = dict(python=sys.version.split()[0], pillow=PIL.__version__, interpreter=sys.executable,
                  isolated=True, saveAndReopen=True, port=server.server_port)
    # A fresh profile has no cached art. Only the running application will
    # request these sheets after its catalog and starter state are available.
    previews = set()
    class Probe(server.RequestHandlerClass):
        def do_GET(self):
            if self.path.startswith("/thumb/"):
                previews.add(self.path)
            super().do_GET()
    server.RequestHandlerClass = Probe
    if visible:
        window(server,profile,True)
        report.update(windowClosed=True, appId=APP_ID)
    else:
        from PIL import Image
        shot = profile.parent/"editor.png"
        result = subprocess.run([*edge_args(profile),"--headless=new","--disable-gpu",
                                 "--window-size=1480,920",f"--screenshot={shot}",
                                 "--virtual-time-budget=12000",server.url],
                                capture_output=True,timeout=75,creationflags=subprocess.CREATE_NO_WINDOW)
        deadline = time.monotonic()+20
        while not shot.is_file() and not result.returncode and time.monotonic()<deadline:
            time.sleep(.1)
        if result.returncode or not shot.is_file():
            raise RuntimeError(f"Edge did not render the library ({result.returncode}). "
                               f"Thumbnail requests: {len(previews)}. {result.stderr[-500:]!r}")
        with Image.open(shot) as im:
            if im.width<800 or len(set(im.convert("L").resize((160,90)).tobytes()))<32:
                raise RuntimeError("Edge returned an empty image.")
            report.update(headless=True, viewport=im.size)
    if len(previews)<2:
        raise RuntimeError("The library did not request any tile previews.")
    report["thumbnailSheets"] = len(previews)
    return report


def run(mode):
    if APP.resolve()!=APP:
        raise ValueError("Invalid desktop runtime location.")
    if mode:
        with tempfile.TemporaryDirectory(dir=APP,prefix="clean-",ignore_cleanup_errors=True) as tmp:
            root = Path(tmp)
            profile = root/"Edge"
            with lock_profile(profile), serving(root,0) as server:
                report = smoke_test(server,profile,mode=="--window-smoke")
            # The listener must have gone away when its desktop session ended.
            import socket
            with socket.socket() as probe:
                probe.settimeout(1)
                if probe.connect_ex(("127.0.0.1",server.server_port))==0:
                    raise RuntimeError("Desktop listener remained open.")
            report["serverClosed"] = True
            (APP/(mode[2:]+".json")).write_text(json.dumps(report,indent=2))
        return
    from mapper_paths import DATA
    profile = DATA/"build/desktop/Edge"
    with lock_profile(profile), serving(DATA,PORT) as server:
        window(server,profile)


if __name__=="__main__":
    mode = sys.argv[1] if len(sys.argv)>1 else ""
    if mode not in ("","--smoke","--window-smoke"):
        raise SystemExit(2)
    with (APP/"desktop.log").open("a",encoding="utf-8") as log:
        sys.stdout = sys.stderr = log
        try:
            run(mode)
        except Exception as exc:
            traceback.print_exc()
            if not mode:
                ct.windll.user32.MessageBoxW(None,str(exc),"KnoxDraft",0x10)
            raise SystemExit(1)
