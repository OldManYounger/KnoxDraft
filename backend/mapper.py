# SPDX-License-Identifier: MPL-2.0
"""KnoxDraft loopback service. Launch with python backend/mapper.py."""
import argparse
import gzip
import json
import secrets

import threading
import traceback
import webbrowser
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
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
                result = editor_export.build(doc, folder, progress)
                for filename in ("local.zip","Workshop.zip"):
                    ensure((folder/filename).is_file(),f"Missing {filename}")
                job["result"] = json.loads(json.dumps(result,default=str))
                job["path"] = str(folder)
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

    def launch(self,key):
        import editor_export
        job = self.get_job(key,True)
        with self.guard:
            ensure("launched" not in job,"Already launched from this build. Export again for a new profile.")
            job["launched"] = editor_export.launch(self.builds/key, job["id"])
            return job["launched"]


class EditorServer(ThreadingHTTPServer):
    daemon_threads = True
    request_queue_size = 64
    def __init__(self,port,root=DATA):
        self.app = App(root)
        super().__init__(("127.0.0.1",port),Handler)
        self.url = f"http://127.0.0.1:{self.server_port}"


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
        self.send_header("Content-Security-Policy","default-src 'self'; img-src 'self' blob: data:; style-src 'self' 'unsafe-inline'; frame-ancestors 'none'; base-uri 'none'")
        self.send_header("Cache-Control","private, max-age=86400" if cache else "no-store")
        if compressed:
            self.send_header("Content-Encoding","gzip")
        if download:
            self.send_header("Content-Disposition",f'attachment; filename="{download}"')
        self.send_header("Content-Length",str(len(content)))
        self.end_headers()
        self.wfile.write(content)

    def handle_request(self):
        app = self.server.app
        url = urlsplit(self.path)
        path = url.path
        params = parse_qs(url.query)
        key = params.get("key",[""])[0]
        if self.headers.get("Host")!=self.server.url[7:] or self.headers.get("Origin",self.server.url)!=self.server.url:
            self.close_connection=True
            return self.reply({"error":"Open the local editor URL."},status=403)
        if self.command=="GET":
            if path=="/":
                html=(ROOT/"frontend/index.html").read_text(encoding="utf-8")
                return self.reply(html.replace("__TOKEN__",app.key).encode(),"text/html; charset=utf-8")
            if path in {"/app.js","/icons.js","/style.css","/render.js","/overview.js","/model.js","/assets.js","/doors.js","/mark.svg",
                        "/transforms.js","/transforms.css","/buildings.js","/buildings.css","/rooms.js","/author.js","/author.css",
                        "/zones.js","/zone_tool.js","/zones.css","/zone_editor.js","/zone_changes.js",
                        "/vehicle_editor.js","/vehicles.css","/zone_editor.css","/zone_list.js",
                        "/forest.js","/foliage.js","/forest_panel.js","/forest.css","/tree_preview.js",
                        "/loot.js","/loot_rules.js","/loot.css","/tile_sets.js","/matches.js","/matches.css"}:
                return self.reply((ROOT/"frontend"/path[1:]).read_bytes(),
                                  {".js":"text/javascript",".css":"text/css",".svg":"image/svg+xml"}[Path(path).suffix])
            if path=="/api/forest-brushes":
                from forest_store import brushes
                return self.reply(brushes(app.store))
            if path=="/api/tile-sets":
                return self.reply(app.tile_set_bytes(),compressed=True)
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
                app.get_job(key,True)
                name="native.zip" if "native" in params else "Workshop.zip" if "workshop" in params else "local.zip"
                return self.reply((app.builds/key/name).read_bytes(),"application/zip",download=name)
        if self.command=="POST":
            size = int(self.headers.get("Content-Length",0))
            if self.headers.get("X-Mapper")!=app.key or not 0<size<=MAX_BYTES+1024:
                self.close_connection=True
                return self.reply({"error":"Invalid editor session or size. Reload the editor or check your file."},status=403)
            body = self.rfile.read(size)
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
            if path=="/api/editable":
                from editor_interchange import export_project
                return self.reply(export_project(check(data)),"application/zip",download="editable.zip")
            if path=="/api/build":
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
            if not isinstance(e,(ValueError,KeyError,FileNotFoundError)):
                traceback.print_exc()
            self.reply({"error":str(e)[:1200] or "Invalid data"},status=400)
    do_POST = do_GET


def main():
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--port",type=int,default=5173)
    parser.add_argument("--no-browser",action="store_true")
    parser.add_argument("--sandbox",action="store_true",help="Use a separate, throwaway project store")
    args=parser.parse_args()
    root=ROOT/"build"/"browser-tests" if args.sandbox else DATA
    try:
        instance=EditorServer(args.port,root)
    except OSError as exc:
        if args.no_browser or getattr(exc, "winerror", None) not in (10048,10013):
            raise
        print("Preferred port unavailable. Using a temporary local port for this window.")
        instance=EditorServer(0,root)
    with instance as server:
        print(f"KnoxDraft   {server.url}\nKeep this window open while editing. Press Ctrl+C to close.",flush=True)
        if not args.no_browser:
            webbrowser.open(server.url)
        try:
            server.serve_forever()
        except KeyboardInterrupt:
            pass


if __name__=="__main__":
    main()
