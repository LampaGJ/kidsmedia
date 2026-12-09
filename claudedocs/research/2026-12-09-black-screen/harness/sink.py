import sys, urllib.parse
from http.server import BaseHTTPRequestHandler, HTTPServer
LOG = open('/tmp/km-work/bs/beacons.log', 'a', buffering=1)
class H(BaseHTTPRequestHandler):
    def do_GET(self):
        q = urllib.parse.urlparse(self.path)
        LOG.write(urllib.parse.unquote(q.query) + '\n')
        self.send_response(204); self.end_headers()
    def log_message(self, *a): pass
HTTPServer(('0.0.0.0', 8124), H).serve_forever()
