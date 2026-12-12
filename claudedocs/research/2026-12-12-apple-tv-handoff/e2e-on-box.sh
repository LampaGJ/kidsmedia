#!/bin/bash
# End-to-end check of #105 Part A on the box, entirely inside /srv/state/atv-spike/e2e/ on loopback ports 18080 (nginx) and
# 18081 (state service). Starts a THROWAWAY nginx and a THROWAWAY state service from the repo's files; touches no live service,
# and sends a command to no Apple TV: the scan is read-only, and the one play request that is not refused by validation is for a
# device with no credentials, which the service refuses as not_paired before it runs any bridge.
# Usage on the box: bash e2e.sh <path to a copy of the repo's sites-available/kidsmedia>
set -u
D=/srv/state/atv-spike/e2e
NGINX=/usr/sbin/nginx
SITE_SRC="$1"
P=/srv/state/atv-spike/progress-e2e.jsonl
stage() { printf '{"job":"atv-e2e","stage":"%s","at":"%s"}\n' "$1" "$(date -u +%TZ)" >> "$P"; }
: > "$P"
rm -rf "$D"; mkdir -p "$D/state" "$D/tmp"
cp /srv/state/atv-spike/state_service.py /srv/state/atv-spike/atv_bridge.py "$D/"

sed -e 's#listen 80 default_server;#listen 127.0.0.1:18080;#' -e '/listen \[::\]:80/d' \
    -e "s#/var/log/nginx/error.log#$D/nginx-error.log#" \
    -e 's#proxy_pass http://127.0.0.1:8081/#proxy_pass http://127.0.0.1:18081/#' "$SITE_SRC" > "$D/site.conf"
cat > "$D/nginx.conf" <<EOF
pid $D/nginx.pid;
error_log $D/nginx-main.log;
events {}
http {
  include /etc/nginx/mime.types;
  access_log off;
  client_body_temp_path $D/tmp/body; proxy_temp_path $D/tmp/proxy; fastcgi_temp_path $D/tmp/fcgi;
  uwsgi_temp_path $D/tmp/uwsgi; scgi_temp_path $D/tmp/scgi;
  include $D/site.conf;
}
EOF
stage nginx-test
$NGINX -t -c "$D/nginx.conf" -p "$D/" 2>&1 | tee "$D/nginx-t.txt"

stage start
nohup python3 -I "$D/state_service.py" --state-dir "$D/state" --port 18081 \
  --atv-python /srv/state/atv-spike/venv/bin/python --atv-storage "$D/no-such.conf" > "$D/service.log" 2>&1 < /dev/null &
echo $! > "$D/service.pid"
$NGINX -c "$D/nginx.conf" -p "$D/" 2>&1
sleep 2
B=http://127.0.0.1:18080
echo "--- health through nginx"; curl -s -m 5 -w ' [%{http_code}]\n' $B/state/v1/health

stage devices-first
echo "--- first GET devices (must answer at once, scanning true)"
curl -s -m 10 -w ' [%{http_code} in %{time_total}s]\n' $B/state/v1/atv/devices
echo "--- health while the scan runs"
curl -s -m 5 -w ' [%{http_code} in %{time_total}s]\n' $B/state/v1/health
echo "--- memory of the service while the bridge runs (kB)"; grep -E 'VmRSS|VmHWM' /proc/$(cat "$D/service.pid")/status
ps -eo pid,rss,args | grep '[a]tv_bridge' | cut -c1-160

stage devices-poll
T0=$(date +%s)
while :; do
  J=$(curl -s -m 10 $B/state/v1/atv/devices)
  case "$J" in *'"scanning":false'*) break ;; esac
  [ $(( $(date +%s) - T0 )) -gt 90 ] && { echo "scan did not finish in 90 s"; break; }
  sleep 2
done
echo "scan took about $(( $(date +%s) - T0 )) s after the first answer"
echo "$J" | python3 -m json.tool

stage play-refusals
FILM=$(curl -s -m 10 http://127.0.0.1/data/library.json | python3 -c 'import sys, json
d = json.load(sys.stdin)
print(d["movies"][0]["files"][0]["path"] if d["movies"] else d["shows"][0]["seasons"][0]["episodes"][0]["path"])')
echo "--- a real library path: $FILM"
BASEMENT=$(echo "$J" | python3 -c 'import sys, json
d = json.load(sys.stdin)
print(next(x["id"] for x in d["devices"] if not x["ready"]))')
post() { curl -s -m 60 -X POST -H 'Content-Type: application/json' -w ' [%{http_code}]\n' -d "$1" $B/state/v1/atv/play; }
echo "--- play: real path, device without credentials (must be not_paired, no bridge run)"
post "$(python3 -c 'import json,sys; print(json.dumps({"id": sys.argv[1], "path": sys.argv[2], "position": 5}))' "$BASEMENT" "$FILM")"
echo "--- play: unknown id"
post "$(python3 -c 'import json,sys; print(json.dumps({"id": "AA:BB:CC:DD:EE:FF", "path": sys.argv[1]}))' "$FILM")"
echo "--- play: traversal"
post '{"id":"AA:BB:CC:DD:EE:FF","path":"../../etc/passwd.mp4"}'
echo "--- play: a client-supplied url"
post '{"id":"AA:BB:CC:DD:EE:FF","path":"x.mp4","url":"http://evil/x"}'
echo "--- the route the service would use to the first Apple TV"
python3 -I - "$D" <<'PY'
import sys
sys.path.insert(0, sys.argv[1])
import state_service as S
print("route src to 192.168.68.80 ->", S.atv_route_src("192.168.68.80"))
PY
echo "--- service log"; cat "$D/service.log"
echo "--- service peak (kB)"; grep -E 'VmHWM' /proc/$(cat "$D/service.pid")/status

stage cleanup
$NGINX -c "$D/nginx.conf" -p "$D/" -s stop 2>&1
kill "$(cat "$D/service.pid")" 2>/dev/null
sleep 1
pgrep -f "$D/state_service.py" >/dev/null && echo "WARNING service still running" || echo "service stopped"
stage complete
