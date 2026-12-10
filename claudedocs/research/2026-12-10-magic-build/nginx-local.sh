#!/usr/bin/env bash
# @pocTriage: runs the REPO nginx site files on this Mac (a throwaway nginx on 127.0.0.1:18081 in /tmp, never the Pi) and measures what issue #86 asks for:
# `nginx -t` on both site files, then curl -I on the wasm, the module, the model and the manifest (type, cache header, gzip), and the gzip size of the 15 MB wasm.
# Usage: bash claudedocs/research/2026-12-10-magic-build/nginx-local.sh   (from the repo root; needs `nginx` from Homebrew and openssl)
set -u
REPO="$(cd "$(dirname "$0")/../../.." && pwd)"
SITES="$REPO/rootfs/etc/nginx/sites-available"
T=/tmp/magic-nginx; rm -rf "$T"; mkdir -p "$T/logs" "$T/ssl"
MIME="$(dirname "$(readlink -f "$(command -v nginx)")")/../etc/nginx/mime.types"; [ -f "$MIME" ] || MIME=/opt/homebrew/etc/nginx/mime.types
PORT=18081
openssl req -x509 -newkey ec -pkeyopt ec_paramgen_curve:prime256v1 -nodes -keyout "$T/ssl/server.key" -out "$T/ssl/server.crt" -subj /CN=localhost -days 2 2>/dev/null

# the site file with only the machine-specific lines replaced (listen, root, error_log, certificate paths); every location and gzip line is the repo's
conf() { # site file, listen line
  sed -e "s#^    listen 80 default_server;#    listen 127.0.0.1:$PORT;#" -e '/^    listen \[::\]:80 default_server;/d' \
      -e "s#^    listen 443 ssl default_server;#    $2#" -e '/^    listen \[::\]:443 ssl default_server;/d' \
      -e "s#root /opt/kidsmedia/web;#root \"$REPO/web\";#" -e "s#/var/log/nginx/error.log#$T/logs/error.log#" \
      -e "s#/etc/ssl/kidsmedia/#$T/ssl/#" "$SITES/$1"
}
wrap() { printf 'worker_processes 1;\npid %s/nginx.pid;\nerror_log %s/logs/error.log warn;\nevents { worker_connections 64; }\nhttp {\n  include %s;\n  default_type application/octet-stream;\n  access_log off;\n  client_body_temp_path %s/b; proxy_temp_path %s/p; fastcgi_temp_path %s/f; uwsgi_temp_path %s/u; scgi_temp_path %s/s;\n' "$T" "$T" "$MIME" "$T" "$T" "$T" "$T" "$T"; cat; printf '}\n'; }
conf kidsmedia "" | wrap > "$T/http.conf"
conf kidsmedia-tls "listen 127.0.0.1:18443 ssl;" | wrap > "$T/tls.conf"

echo "== nginx -t on the port 80 site file, then on the TLS site file (certificate paths and listen address swapped for a throwaway ones)"
nginx -p "$T" -c "$T/http.conf" -t 2>&1 | sed 's/^/   /'
nginx -p "$T" -c "$T/tls.conf" -t 2>&1 | sed 's/^/   /'
echo "   nginx $(nginx -v 2>&1 | sed 's/.*: //'), mime.types has wasm line: $(grep -c 'application/wasm' "$MIME")"

nginx -p "$T" -c "$T/http.conf" 2>&1
sleep 1
M="$REPO/web/vendor/magic"; JS="$(cd "$M" && ls magic-*.js)"; WD="$(cd "$M" && ls -d wasm-*)"; MODEL="$(cd "$M" && ls selfie_segmenter-*.tflite)"
B="http://127.0.0.1:$PORT/vendor/magic"
hdr() { echo "-- $1 ($2)"; curl -sI $2 "$B/$1" | tr -d '\r' | grep -iE '^(HTTP|content-type|content-encoding|cache-control|content-length|vary)' | sed 's/^/   /'; }
echo "== curl -I (Accept-Encoding gzip)"
for f in "$WD/vision_wasm_internal.wasm" "$WD/vision_wasm_internal.js" "$JS" "$MODEL" MANIFEST.json; do hdr "$f" "-H Accept-Encoding:gzip"; done
echo "== curl -I without Accept-Encoding, the wasm"; hdr "$WD/vision_wasm_internal.wasm" ""
echo "== bytes on the wire (curl --compressed, size_download = bytes received, time = seconds; this Mac's CPU, not the Pi Zero W's)"
for f in "$WD/vision_wasm_internal.wasm" "$WD/vision_wasm_internal.js" "$JS" "$MODEL"; do
  raw=$(stat -f %z "$M/$f"); printf '   %-52s raw %9s  ' "$f" "$raw"; curl -s --compressed -o /dev/null -w 'wire %{size_download}  time %{time_total}s\n' "$B/$f"
done
echo "== gzip -5 (nginx gzip_comp_level 5) and gzip -9 of the wasm, by hand"
w="$M/$WD/vision_wasm_internal.wasm"; printf '   gzip -5: %s bytes   gzip -9: %s bytes\n' "$(gzip -5 -c "$w" | wc -c | tr -d ' ')" "$(gzip -9 -c "$w" | wc -c | tr -d ' ')"
echo "== a dotfile under /vendor/magic/ is still refused"; curl -s -o /dev/null -w '   /vendor/magic/.DS_Store -> %{http_code}\n' "$B/.DS_Store"
nginx -p "$T" -c "$T/http.conf" -s stop 2>&1; sleep 0.5
echo "== the same wasm request on an nginx whose mime.types has NO wasm line (an older Pi nginx): the regex location must still give application/wasm"
grep -v 'application/wasm' "$MIME" > "$T/mime-no-wasm.types"; sed "s#include $MIME;#include $T/mime-no-wasm.types;#" "$T/http.conf" > "$T/http2.conf"
nginx -p "$T" -c "$T/http2.conf" 2>&1; sleep 1; hdr "$WD/vision_wasm_internal.wasm" ""; nginx -p "$T" -c "$T/http2.conf" -s stop 2>&1; sleep 0.5; rm -rf "$T"
