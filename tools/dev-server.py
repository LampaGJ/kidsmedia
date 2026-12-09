#!/usr/bin/env python3
"""Local stand-in for the Pi's nginx, for testing web/ on the Mac.

    python3 -I tools/dev-server.py --data /tmp/km-data --media /Volumes/KidsMedia [--port 8099]

Maps like rootfs/etc/nginx/sites-available/kidsmedia:
    /        -> web/
    /data/   -> --data  (the .kidsmedia bundle: library.json, art/)
    /media/  -> --media (the library root), with Range requests (206)
    /healthz -> "ok"
    /state/  -> the per-profile state service (tools/state_service.py) on 127.0.0.1:--state-port, started here when that
                file exists; when it is missing or down, a 503 JSON answer, so the web client's offline path is exercised
Dotfile path segments return 404. Stdlib only. Not for production.

@pocTriage: dev-only static file server, no data transformation.
"""
import argparse
import email.utils
import mimetypes
import os
import http.client
import json
import re
import subprocess
import sys
import time
import urllib.parse
from http import HTTPStatus
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

mimetypes.add_type("video/mp4", ".mp4")
mimetypes.add_type("video/x-m4v", ".m4v")
mimetypes.add_type("text/javascript", ".js")
mimetypes.add_type("image/svg+xml", ".svg")
mimetypes.add_type("application/manifest+json", ".webmanifest")
mimetypes.add_type("application/x-apple-aspen-config", ".mobileconfig")   # #54: Safari offers it as a configuration profile
mimetypes.add_type("application/x-x509-ca-cert", ".crt")
mimetypes.add_type("application/vnd.apple.shortcut", ".shortcut")   # #54 v2
CHUNK = 256 * 1024
PROGRESS = "reports/.progress/dev-server.json"  # pollable heartbeat: requests served
HITS = {"n": 0, "t": 0.0}
WEB = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "web")


class Handler(BaseHTTPRequestHandler):
    server_version = "kidsmedia-dev"
    protocol_version = "HTTP/1.1"
    roots = {}
    state_port = None

    def log_message(self, fmt, *args):
        if os.environ.get("DEV_QUIET") != "1":
            sys.stderr.write("%s %s\n" % (self.address_string(), fmt % args))

    def resolve(self):
        path = urllib.parse.unquote(urllib.parse.urlsplit(self.path).path)
        if path == "/healthz":
            return "ok"
        for prefix, key in (("/data/", "data"), ("/media/", "media")):
            if path.startswith(prefix):
                base, rel = self.roots[key], path[len(prefix):]
                break
        else:
            base, rel = self.roots["web"], ("secure.html" if path == "/secure" else path.lstrip("/")) or "index.html"   # /secure is web/secure.html (nginx: location = /secure)
        parts = rel.split("/")
        if any(p in ("..",) or p.startswith(".") for p in parts if p):
            return None
        full = os.path.normpath(os.path.join(base, *parts))
        if not full.startswith(os.path.normpath(base) + os.sep):
            return None
        if os.path.isdir(full):
            full = os.path.join(full, "index.html")
        return full if os.path.isfile(full) else None

    def do_HEAD(self):
        self.serve(head=True)

    def do_GET(self):
        if self.path.startswith("/state/"):
            return self.proxy_state()
        self.serve(head=False)

    def do_POST(self):
        self.proxy_state() if self.path.startswith("/state/") else self.send_plain(404, b"not found\n")

    def do_PUT(self):
        self.proxy_state() if self.path.startswith("/state/") else self.send_plain(404, b"not found\n")

    def proxy_state(self):
        """Forward /state/ to the local state service; any failure to reach it is a clear 503 JSON."""
        self.beat()
        n = int(self.headers.get("Content-Length") or 0)
        body = self.rfile.read(n) if n else None
        port = Handler.state_port
        try:
            if not port:
                raise ConnectionError("no state service")
            conn = http.client.HTTPConnection("127.0.0.1", port, timeout=10)
            hdrs = {k: v for k, v in self.headers.items() if k.lower() in ("content-type", "accept", "if-none-match")}
            conn.request(self.command, self.path, body=body, headers=hdrs)
            r = conn.getresponse()
            data = r.read()
            self.send_response(r.status)
            for k, v in r.getheaders():
                if k.lower() in ("content-type", "cache-control", "etag"):
                    self.send_header(k, v)
            self.send_header("Content-Length", str(len(data)))
            self.end_headers()
            self.wfile.write(data)
            conn.close()
        except (OSError, http.client.HTTPException):
            msg = json.dumps({"error": "state service unavailable"}).encode()
            self.send_response(503)
            self.send_header("Content-Type", "application/json")
            self.send_header("Retry-After", "5")
            self.send_header("Content-Length", str(len(msg)))
            self.end_headers()
            self.wfile.write(msg)

    def send_plain(self, code, body=b"", ctype="text/plain"):
        self.send_response(code)
        self.send_header("Content-Type", ctype)
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        if body and self.command != "HEAD":
            self.wfile.write(body)

    def beat(self):
        HITS["n"] += 1
        if time.time() - HITS["t"] >= 5:
            HITS["t"] = time.time()
            os.makedirs(os.path.dirname(PROGRESS), exist_ok=True)
            with open(PROGRESS, "w") as f:
                f.write('{"job":"dev-server","requests":%d,"ts":%d}\n' % (HITS["n"], time.time()))

    def serve(self, head):
        self.beat()
        target = self.resolve()
        if target == "ok":
            return self.send_plain(200, b"ok\n")
        if target is None:
            return self.send_plain(404, b"not found\n")
        st = os.stat(target)
        size = st.st_size
        ctype = mimetypes.guess_type(target)[0] or "application/octet-stream"
        start, end, code = 0, size - 1, 200
        rng = self.headers.get("Range")
        if rng:
            m = re.fullmatch(r"bytes=(\d*)-(\d*)", rng.strip())
            if m and (m.group(1) or m.group(2)):
                if m.group(1):
                    start = int(m.group(1))
                    end = min(int(m.group(2)), size - 1) if m.group(2) else size - 1
                else:
                    start = max(0, size - int(m.group(2)))
                if start >= size or start > end:
                    self.send_response(416)
                    self.send_header("Content-Range", "bytes */%d" % size)
                    self.send_header("Content-Length", "0")
                    self.end_headers()
                    return
                code = 206
        self.send_response(code)
        self.send_header("Content-Type", ctype)
        self.send_header("Accept-Ranges", "bytes")
        self.send_header("Content-Length", str(end - start + 1))
        self.send_header("Last-Modified", email.utils.formatdate(st.st_mtime, usegmt=True))
        if code == 206:
            self.send_header("Content-Range", "bytes %d-%d/%d" % (start, end, size))
        base = os.path.basename(target)
        self.send_header("Cache-Control", "no-cache" if base in ("library.json", "index.html") or
                         not self.path.startswith(("/data/art/", "/media/")) else "public, max-age=3600")
        self.end_headers()
        if head:
            return
        try:
            with open(target, "rb") as f:
                f.seek(start)
                left = end - start + 1
                while left > 0:
                    buf = f.read(min(CHUNK, left))
                    if not buf:
                        break
                    self.wfile.write(buf)
                    left -= len(buf)
        except (BrokenPipeError, ConnectionResetError):
            pass  # a player seeking away closes the old connection


def main():
    ap = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    ap.add_argument("--data", required=True, help="dir holding library.json and art/")
    ap.add_argument("--media", required=True, help="library root served at /media/")
    ap.add_argument("--web", default=WEB)
    ap.add_argument("--port", type=int, default=8099)
    ap.add_argument("--host", default="127.0.0.1")
    ap.add_argument("--state-dir", default="/tmp/kidsmedia-state-dev", help="state service data dir (started here when tools/state_service.py exists)")
    ap.add_argument("--state-port", type=int, default=8081)
    ap.add_argument("--no-state", action="store_true", help="do not start the state service: /state/ answers 503")
    a = ap.parse_args()
    Handler.roots = {"web": os.path.abspath(a.web), "data": os.path.abspath(a.data), "media": os.path.abspath(a.media)}
    svc = os.path.join(os.path.dirname(os.path.abspath(__file__)), "state_service.py")
    child = None
    Handler.state_port = a.state_port        # a state service started by someone else (for example to test an outage) is used too
    if not a.no_state and os.path.isfile(svc):
        os.makedirs(a.state_dir, exist_ok=True)
        child = subprocess.Popen([sys.executable, "-I", svc, "--state-dir", a.state_dir, "--port", str(a.state_port)])
        print("state service: pid %d on 127.0.0.1:%d, data in %s" % (child.pid, a.state_port, a.state_dir), flush=True)
    elif not os.path.isfile(svc):
        print("state service: tools/state_service.py not present, /state/ answers 503", flush=True)
    srv = ThreadingHTTPServer((a.host, a.port), Handler)
    print("http://%s:%d/  (Ctrl-C to stop)" % (a.host, a.port), flush=True)
    try:
        srv.serve_forever()
    except KeyboardInterrupt:
        pass
    finally:
        if child:
            child.terminate()


if __name__ == "__main__":
    main()
