import os, sys, mimetypes
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import urllib.parse
mimetypes.add_type('text/javascript', '.js')
ROOTFILE = '/tmp/km-work/bs/root.txt'
class H(BaseHTTPRequestHandler):
    def do_GET(self):
        u = urllib.parse.urlparse(self.path); p = urllib.parse.unquote(u.path)
        root = open(ROOTFILE).read().strip()
        if p.startswith('/data/'): f = '/tmp/km-data/' + p[6:]
        else: f = os.path.join(root, p.lstrip('/') or 'index.html')
        if not os.path.isfile(f): self.send_response(404); self.end_headers(); return
        body = open(f, 'rb').read(); ct = mimetypes.guess_type(f)[0] or 'application/octet-stream'
        self.send_response(200); self.send_header('Content-Type', ct); self.send_header('Content-Length', str(len(body)))
        # lib.js is the file that goes stale: a heuristic/long cache stands in for any cache that does not revalidate
        self.send_header('Cache-Control', 'max-age=3600' if p.endswith('/lib.js') or p.endswith('lib.js') else 'no-cache')
        self.end_headers(); self.wfile.write(body)
    def log_message(self, fmt, *a): open('/tmp/km-work/bs/stale-access.log','a').write((fmt % a) + '\n')
ThreadingHTTPServer(('127.0.0.1', 8128), H).serve_forever()
