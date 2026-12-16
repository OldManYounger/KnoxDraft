# SPDX-License-Identifier: MPL-2.0
"""One-use launcher handoff, bounded loopback transport and legacy preference transfer."""
import hashlib
from base64 import b64encode
from http.server import BaseHTTPRequestHandler, HTTPServer, ThreadingHTTPServer
import json
import secrets
import socket
import threading
import time

from mapper_config import ROOT

LEGACY_PORT = {"browser": 5173, "desktop": 5174}


def matches(value, secret):
    return bool(secret and isinstance(value, str) and value.isascii()
                and secrets.compare_digest(value, secret))


class LocalServer(ThreadingHTTPServer):
    """Keep slow connections, simultaneous imports and image decoding bounded."""
    request_queue_size = 32
    allow_reuse_address = False
    daemon_threads = True

    def __init__(self, port, handler):
        self._slots = threading.BoundedSemaphore(32)
        self.work = threading.BoundedSemaphore(4)
        self.large = threading.BoundedSemaphore(2)
        self._auth = threading.Lock()
        self._ticket = secrets.token_urlsafe(32)
        self._deadline = time.monotonic() + 120
        self.media_key = secrets.token_urlsafe(32)
        self.closing = threading.Event()
        self.connected = threading.Event()
        self._exit_timer = None
        self.last_seen = time.monotonic()
        super().__init__(("127.0.0.1", port), handler)
        self.origin = f"http://127.0.0.1:{self.server_port}"
        # The URL fragment stays out of HTTP requests and access logs.
        self.url = self.origin + "/#" + self._ticket

    def server_bind(self):
        if hasattr(socket, "SO_EXCLUSIVEADDRUSE"):
            self.socket.setsockopt(socket.SOL_SOCKET, socket.SO_EXCLUSIVEADDRUSE, 1)
        super().server_bind()

    def exchange(self, secret):
        with self._auth:
            if time.monotonic() >= self._deadline or not matches(secret, self._ticket):
                return None
            self._ticket = None
            self.url = self.origin
            return dict(key=self.app.key, media=self.media_key)

    def presence(self, leaving=False):
        with self._auth:
            if self._exit_timer:
                self._exit_timer.cancel()
                self._exit_timer = None
            if leaving:
                # Reloads and custom sheet imports briefly navigate away.
                self._exit_timer = threading.Timer(12, self.closing.set)
                self._exit_timer.daemon = True
                self._exit_timer.start()
            else:
                self.connected.set()
                self.last_seen = time.monotonic()

    def server_close(self):
        with self._auth:
            if self._exit_timer:
                self._exit_timer.cancel()
            self._ticket = self.media_key = self.app.key = None
        self.closing.set()
        super().server_close()

    def process_request(self, request, address):
        if not self._slots.acquire(False):
            self.shutdown_request(request)
            return
        try:
            request.settimeout(15)
            super().process_request(request, address)
        except Exception:
            self._slots.release()
            raise

    def process_request_thread(self, request, address):
        try:
            super().process_request_thread(request, address)
        finally:
            self._slots.release()


def legacy_bridge(origin, mode):
    """Offer a short-lived, read-only page on the old origin. Never send it editor credentials."""
    port = LEGACY_PORT[mode]
    path = "/" + secrets.token_urlsafe(24)
    script = (ROOT/"frontend/legacy.js").read_text(encoding="utf8").replace(
        "__EDITOR_ORIGIN__", json.dumps(origin)).encode()
    digest = b64encode(hashlib.sha256(script).digest()).decode()
    page = b'<!doctype html><meta charset=utf-8><script>' + script + b'</script>'

    class Reader(BaseHTTPRequestHandler):
        def log_message(self, *args):
            pass

        def do_GET(self):
            if self.path != path or self.headers.get("Host") != f"127.0.0.1:{port}":
                return self.send_error(404)
            self.send_response(200)
            self.send_header("Content-Security-Policy", "default-src 'none'; frame-ancestors "
                             + origin + "; script-src 'sha256-" + digest + "'")
            self.send_header("Content-Type", "text/html; charset=utf-8")
            self.send_header("Cache-Control", "no-store")
            self.send_header("Referrer-Policy", "no-referrer")
            self.send_header("Content-Length", str(len(page)))
            self.end_headers()
            self.wfile.write(page)
            self.server.sent = True

    class Temporary(HTTPServer):
        allow_reuse_address = False
        sent = False
        timeout = .25

        def server_bind(self):
            if hasattr(socket, "SO_EXCLUSIVEADDRUSE"):
                self.socket.setsockopt(socket.SOL_SOCKET, socket.SO_EXCLUSIVEADDRUSE, 1)
            super().server_bind()

        def get_request(self):
            client, address = super().get_request()
            client.settimeout(1)
            return client, address

    def listen(server):
        with server:
            deadline = time.monotonic() + 10
            while not server.sent and time.monotonic() < deadline:
                server.handle_request()

    httpd = Temporary(("127.0.0.1", port), Reader)
    threading.Thread(target=listen, args=(httpd,), daemon=True).start()
    return f"http://127.0.0.1:{port}{path}"
