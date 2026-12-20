# SPDX-License-Identifier: MPL-2.0
"""KnoxDraft loopback service. Launch with python backend/mapper.py."""
import argparse
from hashlib import file_digest, sha256
import gzip
import json
import secrets
import threading
import traceback
import webbrowser
from http.server import BaseHTTPRequestHandler
import time
from local_session import LocalServer, LEGACY_PORT, legacy_bridge, matches
from storage import Storage
from pathlib import Path
from urllib.parse import urlsplit, unquote, parse_qs
from uuid import uuid4

from editor_model import ROOT, Store, LAYERS, MAX_BYTES, starter, validate, check, ensure
from editor_assets import catalog, sheet_path, thumbnail_path
from room_plans import restore_room_sources, room_types
from mapper_paths import DATA


def encode(data):
    return json.dumps(data,ensure_ascii=False,separators=(",",":")).encode("utf-8")


class App:
    def __init__(self,root):
        self.store = Store(root/"projects")
        self.builds = root/"build"/"editor"
        self.builds.mkdir(parents=True,exist_ok=True)
        ensure(self.builds.resolve().is_relative_to(root.resolve()),"Build folder outside project")
        self.key = secrets.token_urlsafe(24)
        self.jobs = {}
        self.proofs = {}
        self.storage = Storage(root, self.jobs)
        self.launching = threading.Lock()
        self.guard = threading.Lock()
        self.compiling = threading.Lock()
        self.index = None
        self.tile_sets = None

    def catalog_bytes(self):
        with self.guard:
            if self.index is None:
                self.index = gzip.compress(encode(catalog()),compresslevel=3)
            return self.index

    def tile_set_bytes(self):
        from tile_sets import build
        with self.guard:
            if self.tile_sets is None:
                self.tile_sets=gzip.compress(encode(build(catalog())),compresslevel=3)
            return self.tile_sets

    def start(self,doc):
        issues = validate(doc,catalog())
        ensure(not any(i["level"]=="error" for i in issues),"Fix the validation errors before exporting.")
        ensure(self.compiling.acquire(False),"Another export is still running.")
        if len(self.jobs) >= 64:
            expired = next(iter(self.jobs))
            self.jobs.pop(expired)
            self.proofs.pop(expired, None)
        key = uuid4().hex
        job = self.jobs[key] = dict(key=key,status="working",messages=[],id=doc["id"])
        folder = self.builds/key
        def run():
            try:
                import editor_export
                folder.mkdir()
                def progress(s):
                    job["messages"].append(str(s))
                progress("Preparing project")
                proof = {}
                result = editor_export.build(doc, folder, progress, proof=proof)
                archives = {}
                for name in ("local.zip", "Workshop.zip", "native.zip"):
                    path = folder/name
                    if name == "native.zip" and not path.exists():
                        continue
                    ensure(path.is_file() and path.resolve() == path, f"Missing {name}")
                    with path.open("rb") as stream:
                        archives[name] = (path.stat().st_size, file_digest(stream, "sha256").digest())
                self.proofs[key] = dict(proof, archives=archives)
                job["result"] = json.loads(json.dumps(result,default=str))
                job["path"] = str(folder)
                self.storage.mark_export(key)
                job["status"] = "done"
            except Exception as exc:
                traceback.print_exc()
                job["error"] = str(exc)[:1500] or "Build failed"
                job["status"] = "failed"
            finally:
                self.compiling.release()
        threading.Thread(target=run,daemon=False).start()
        return {"key":key}

    def get_job(self,key,ready=False):
        ensure(key in self.jobs,"Unknown job")
        job = self.jobs[key]
        ensure(not ready or job["status"]=="done","Build not complete")
        return job

    def download(self, key, name):
        self.get_job(key, True)
        expected = self.proofs.get(key, {}).get("archives", {}).get(name)
        path = self.builds/key/name
        error = "This download is missing or changed. Export the project again."
        ensure(expected and path.resolve() == path and path.is_file(), error)
        size, digest = expected
        ensure(path.stat().st_size == size, error)
        with path.open("rb") as stream:
            data = stream.read(size+1)
        ensure(len(data) == size and sha256(data).digest() == digest, error)
        return data

    def launch(self,key):
        import editor_export
        job = self.get_job(key,True)
        ensure(self.launching.acquire(False), "A game launch is already pending.")
        try:
            ensure("launched" not in job, "Already launched from this build. Export again for a new profile.")
            proof = self.proofs.get(key)
            ensure(proof, "Build verification expired. Export again.")
            if not editor_export.confirm_launch(job["id"]):
                return {"cancelled": True}
            ensure(self.key, "The editor session has ended.")
            job["launched"] = editor_export.launch(self.builds/key, job["id"], proof)
            self.storage.mark_play(job["launched"])
            return job["launched"]
        finally:
            self.launching.release()


class EditorServer(LocalServer):
    def __init__(self, port=0, root=DATA, *, mode=None):
        self.app = App(root)
        self.mode = mode
        self.legacy_started = False
        super().__init__(port, Handler)

    def connect(self):
        self.presence()
        source = self.mode
        if (not source or self.legacy_started or
                source in self.app.storage.preferences().get("migrated", [])):
            return {}
        self.legacy_started = True
        try:
            return dict(legacy=legacy_bridge(self.origin, source), source=source)
        except OSError:
            return dict(retry="Close the previous editor and restart to import older preferences.")


class Handler(BaseHTTPRequestHandler):
    protocol_version = "HTTP/1.1"

    def log_message(self,*args):
        pass

    def reply(self,content,mime="application/json",status=200,compressed=False,download=None,cache=False):
        if mime=="application/json" and not isinstance(content,bytes):
            content=encode(content)
        self.send_response(status)
        self.send_header("Content-Type",mime)
        self.send_header("X-Content-Type-Options","nosniff")
        self.send_header("Cross-Origin-Resource-Policy","same-origin")
        self.send_header("X-Frame-Options","DENY")
        frame = f"http://127.0.0.1:{LEGACY_PORT[self.server.mode]}" if self.server.mode else "'none'"
        self.send_header("Content-Security-Policy", "default-src 'self'; img-src 'self' blob: data:; "
                         "style-src 'self' 'unsafe-inline'; frame-ancestors 'none'; object-src 'none'; "
                         "base-uri 'none'; form-action 'none'; frame-src " + frame)
        self.send_header("Referrer-Policy", "no-referrer")
        self.send_header("Cross-Origin-Opener-Policy", "same-origin")
        self.send_header("Permissions-Policy", "camera=(), microphone=(), geolocation=()")
        self.send_header("Cache-Control","private, max-age=86400" if cache else "no-store")
        if compressed:
            self.send_header("Content-Encoding","gzip")
        if download:
            self.send_header("Content-Disposition",f'attachment; filename="{download}"')
        self.send_header("Content-Length",str(len(content)))
        self.end_headers()
        self.wfile.write(content)

    def handle_request(self):
        server = self.server
        host = self.headers.get_all("Host", [])
        origins = self.headers.get_all("Origin", [])
        if (host != [server.origin[7:]] or origins not in ([], [server.origin])
                or self.headers.get("Sec-Fetch-Site") == "cross-site" or len(self.path) > 4096):
            return self.reject()
        url = urlsplit(self.path)
        path = url.path
        if url.scheme or url.netloc or self.headers.get_all("Transfer-Encoding"):
            return self.reject()
        lengths = self.headers.get_all("Content-Length", [])
        if len(lengths)>1 or (lengths and (not lengths[0].isdigit() or len(lengths[0])>10)):
            return self.reject()
        size = int(lengths[0]) if lengths else 0
        if self.command == "POST" and path == "/session":
            if size or origins != [server.origin]:
                return self.reject()
            result = server.exchange(self.headers.get("X-Knox-Launch"))
            return self.reply(result) if result else self.reject()
        if self.command == "GET":
            if size:
                return self.reject()
            if path == "/":
                return self.reply((ROOT/"frontend/index.html").read_bytes(),"text/html; charset=utf-8")
            if path in {"/app.js","/icons.js","/style.css","/render.js","/overview.js","/model.js","/assets.js","/doors.js","/mark.svg",
                        "/transforms.js","/transforms.css","/buildings.js","/buildings.css","/rooms.js","/author.js","/author.css",
                        "/roof_geometry.js","/roof_footprint.js","/roof_assets.js","/roofs.js","/roof_editor.js","/roofs.css",
                        "/roof_preview.js","/room_groups.js","/group_editor.js",
                        "/zones.js","/zones.css","/zone_tool.js","/zone_editor.js","/zone_changes.js",
                        "/vehicle_editor.js","/vehicles.css","/zone_editor.css","/zone_list.js","/basement_editor.js",
                        "/forest.js","/foliage.js","/forest_panel.js","/forest.css","/tree_preview.js",
                        "/loot.js","/loot_rules.js","/loot.css","/tile_sets.js","/matches.js","/matches.css",
                        "/session.js","/storage.js","/storage.css","/edges.js"}:
                return self.reply((ROOT/"frontend"/path[1:]).read_bytes(),
                                  {".js":"text/javascript",".css":"text/css",".svg":"image/svg+xml"}[Path(path).suffix])
        if self.command == "GET" and path.startswith("/art/"):
            # Image elements cannot send custom headers. This independent key
            # grants access only to rendered artwork, never to projects or commands.
            token, _, tail = path[5:].partition("/")
            path = "/" + tail
            if not matches(token,server.media_key) or not (
                    path.startswith(("/thumb/","/sheet/","/tree/")) or path=="/api/atlas.png"):
                return self.reject()
        elif not matches(self.headers.get("X-Mapper"),server.app.key):
            return self.reject()
        if self.command=="POST" and not 0<size<=MAX_BYTES+1024:
            return self.reject(413, "File exceeds the 64 MiB limit or is empty.")
        if path in ("/api/active","/api/leaving","/api/connected") and size>128:
            return self.reject()
        large = size > 4*1024*1024 or path in ("/api/file", "/api/load", "/api/startup", "/api/vanilla", "/api/import")
        if self.command=="POST" or large or path in ("/api/atlas", "/api/storage", "/api/list", "/api/prefabs", "/api/preferences"):
            if not server.work.acquire(timeout=2):
                return self.reject(503, "The editor is busy. Please retry in a moment.")
            acquired = False
            try:
                if large:
                    acquired = server.large.acquire(timeout=2)
                    if not acquired:
                        return self.reject(503, "Finish another large import or download and try again.")
                return self.dispatch(path, url.query, size)
            finally:
                if acquired:
                    server.large.release()
                server.work.release()
        return self.dispatch(path, url.query, size)

    def reject(self, status=403, reason="Open KnoxDraft from its launcher. The editor session is private."):
        self.close_connection = True
        return self.reply({"error":reason}, status=status)

    def dispatch(self, path, query, size):
        app = self.server.app
        params = parse_qs(query, max_num_fields=20)
        key = params.get("key",[""])[0]
        if self.command=="GET":
            if path=="/api/preferences":
                return self.reply(app.storage.preferences())
            if path=="/api/prefabs":
                return self.reply(app.storage.prefabs())
            if path=="/api/storage":
                return self.reply(app.storage.report())
            if path=="/api/forest-brushes":
                from forest_store import brushes
                return self.reply(brushes(app.store))
            if path=="/api/tile-sets":
                return self.reply(app.tile_set_bytes(),compressed=True)
            if path=="/api/roof-assets":
                from roof_assets import palette
                return self.reply(palette())
            if path=="/api/catalog":
                return self.reply(app.catalog_bytes(),compressed=True)
            if path.startswith("/tree/"):
                from tree_art import sprite
                return self.reply(sprite(unquote(path[6:])),"image/png",cache=True)
            if path.startswith(("/sheet/","/thumb/")):
                name=unquote(path.split("/",2)[2])
                resolve=sheet_path if path.startswith("/sheet/") else thumbnail_path
                return self.reply(resolve(name).read_bytes(),"image/png",cache=True)
            if path=="/api/atlas":
                from atlas import public_index
                from map_features import BIOMES
                return self.reply(gzip.compress(encode({**public_index(),"biomes":BIOMES}),compresslevel=3),compressed=True)
            if path=="/api/atlas.png":
                from atlas import overview
                return self.reply(overview(),"image/png",cache=True)
            if path=="/api/startup":
                data=app.store.resume()
                data["project"]=restore_room_sources(data["project"]) if "key" in data else starter()
                return self.reply(dict(data,layers=LAYERS,roomTypes=room_types()))
            if path=="/api/starter":
                return self.reply({"project":starter(),"layers":LAYERS,"roomTypes":room_types()})
            if path=="/api/list":
                return self.reply(app.store.listing())
            if path=="/api/load":
                return self.reply(restore_room_sources(app.store.load(key,"recovery" in params)))
            if path=="/api/job":
                return self.reply(app.get_job(key))
            if path=="/api/file":
                name="native.zip" if "native" in params else "Workshop.zip" if "workshop" in params else "local.zip"
                return self.reply(app.download(key,name),"application/zip",download=name)
        if self.command=="POST":
            deadline = time.monotonic()+45
            body = bytearray()
            while len(body) < size:
                remaining = deadline-time.monotonic()
                if remaining <= 0:
                    return self.reject(408,"Request timeout.")
                self.connection.settimeout(min(15,remaining))
                chunk = self.rfile.read1(min(262144, size-len(body)))
                if not chunk:
                    return self.reject(400,"Incomplete request.")
                body.extend(chunk)
            self.connection.settimeout(15)
            if path=="/api/connected":
                return self.reply(self.server.connect())
            if path in ("/api/active","/api/leaving"):
                self.server.presence(path.endswith("/leaving"))
                return self.reply({})
            if path=="/api/custom":
                from editor_assets import add_custom
                result=add_custom(params.get("name",[""])[0],params.get("owner",[""])[0],body)
                with app.guard:
                    app.index=None
                    app.tile_sets=None
                return self.reply(result)
            if path=="/api/import":
                name=params.get("name",[""])[0]
                if name.lower().endswith((".zmap",".json")):
                    return self.reply({"project":restore_room_sources(check(json.loads(body))),"warnings":[]})
                from editor_interchange import import_project
                doc,warnings = import_project(name,body)
                return self.reply({"project":restore_room_sources(check(doc)),"warnings":warnings})
            data=json.loads(body)
            if path=="/api/preferences":
                return self.reply(app.storage.save(data))
            if path=="/api/storage":
                return self.reply(app.storage.action(data))
            if path=="/api/forest-brushes":
                from forest_store import brushes
                return self.reply(brushes(app.store,data))
            if path=="/api/tree-preview":
                from tree_biomes import preview
                from tree_art import inventory
                result=preview(data["origin"],data["size"])
                result["art"]=inventory()
                return self.reply(gzip.compress(encode(result),compresslevel=3),compressed=True)
            if path=="/api/container-loot":
                from loot_inspector import distributions
                return self.reply(gzip.compress(encode(distributions(data)),compresslevel=3),compressed=True)
            if path == "/api/zone-options":
                from map_features import zone_options
                return self.reply(zone_options(data))
            if path == "/api/zone-check":
                from map_features import check_zone_edit
                check_zone_edit(data)
                return self.reply({"ok":True})
            if path in ("/api/vanilla","/api/zones"):
                import vanilla
                from atlas import zone_overlay
                origin,size=data["origin"],data["size"]
                if path=="/api/zones":
                    rows=zone_overlay(origin,size)
                    if data.get("details"):
                        from map_features import BIOMES
                        from room_plans import building_links
                        from reference_zones import schema
                        protected,owners=building_links(origin,size)
                        return self.reply(dict(rows=rows,biomes=BIOMES,zoneSchema=schema(),
                                               protectedRooms=protected,roomOwners=owners))
                    return self.reply(rows)
                doc=vanilla.import_cells(origin,size)
                raw=encode(doc)
                ensure(len(raw)<=MAX_BYTES,"Selection exceeds 64 MiB. Choose a smaller rectangle.")
                return self.reply(gzip.compress(raw,compresslevel=2),compressed=True)
            if path=="/api/diff":
                from vanilla_export import _changes
                from vanilla import verify_source, baseline
                check(data)
                verify_source(data)
                before=baseline(data)
                delta=_changes(data,before)
                squares=sum(len(group) for group in delta.values())
                changes=[]
                for (cx,cy), group in sorted(delta.items()):
                    for (x,y,z), details in group.items():
                        if len(changes)>=100:
                            break
                        changes.append([[x+cx*256,y+cy*256,z],details])
                return self.reply(dict(squares=squares,changes=changes,heat=data["heat"]!=before["heat"],
                                       rooms=data["rooms"]!=before["rooms"]))
            if path=="/api/last-view":
                return self.reply(app.store.remember(key,data))
            if path=="/api/save":
                return self.reply(app.store.save(key,data,"recovery" in params))
            if path=="/api/validate":
                return self.reply(validate(data,catalog()))
            if path=="/api/building-warnings":
                from room_plans import building_warnings
                return self.reply(building_warnings(check(data)))
            if path=="/api/editable":
                from editor_interchange import export_project
                return self.reply(export_project(check(data)),"application/zip",download="editable.zip")
            if path=="/api/build":
                # The review action is separate from the imported project itself.
                if isinstance(data,dict) and data.get("dependencies"):
                    ensure(params.get("providers") == ["reviewed"], "Review the Workshop items before building.")
                return self.reply(app.start(data))
            if path=="/api/launch":
                return self.reply(app.launch(key))
        return self.reply({"error":"Not found"},status=404)

    def do_GET(self):
        try:
            return self.handle_request()
        except (BrokenPipeError,ConnectionResetError,ConnectionAbortedError):
            pass
        except Exception as e:
            self.close_connection = True
            if isinstance(e, (ValueError, KeyError, FileNotFoundError)):
                self.reply({"error":str(e)[:1200] or "Invalid data"},status=400)
            else:
                traceback.print_exc()
                self.reply({"error":"Could not complete the request. Check the local editor log."},status=400)
    do_POST = do_GET


def main():
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--port",type=int,default=0)
    parser.add_argument("--no-browser",action="store_true")
    parser.add_argument("--sandbox",action="store_true",help="Use a separate, throwaway project store")
    args=parser.parse_args()
    root=ROOT/"build"/"browser-tests" if args.sandbox else DATA
    try:
        instance=EditorServer(args.port,root,mode=None if args.sandbox else "browser")
    except OSError as exc:
        if args.no_browser or getattr(exc, "winerror", None) not in (10048,10013):
            raise
        instance=EditorServer(0,root,mode=None if args.sandbox else "browser")
    with instance as server:
        server.timeout = .5
        print("Keep this window open while editing. Press Ctrl+C to close.", flush=True)
        if args.no_browser or not webbrowser.open(server.url):
            print("Private one-time link (expires in two minutes):", server.url, flush=True)
        try:
            while not server.closing.is_set():
                server.handle_request()
                if not server.connected.is_set() and time.monotonic()-server.last_seen>150:
                    break
        except KeyboardInterrupt:
            pass


if __name__=="__main__":
    main()
