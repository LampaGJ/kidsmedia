#!/bin/bash
# Research script for issue #108, run on the Pi as the login user (it uses sudo -n -u kidsmediastate, the service's own user).
# It starts a SECOND copy of the state service on 127.0.0.1:18081 with its own state folder (the live service on :8081 is not touched),
# asks it for the Apple TV list so that it starts its warm launcher, and measures: memory of the service and of the warm child
# (resident size and proportional size), that the child leaves when the service is stopped (SIGTERM), when the service is killed
# (SIGKILL: the child sees the end of its input), and by itself 45 s after the last list request. It never plays and never connects
# to an Apple TV: the warm launcher only imports until a play request arrives, and this script sends none.
# Run from the scratch folder that holds copies of tools/state_service.py and tools/atv_bridge.py.
set -u
cd "$(dirname "$0")"
HERE=$(pwd)
PY=/opt/kidsmedia-atv/venv/bin/python
PORT=18081
STATE="$HERE/state"
LOG="$HERE/service.log"
USER_SVC=kidsmediastate
BOUND=$((SECONDS + 400))

say() { echo "[$(date +%T)] $*"; }
kb() { awk -v k="$2" '$1 == k ":" {print $2}' "/proc/$1/status"; }
pss() { sudo -n cat "/proc/$1/smaps_rollup" 2>/dev/null | awk '$1 == "Pss:" {print $2}'; }
svc_pid() { pgrep -u "$USER_SVC" -f "state_service.py --state-dir $STATE" | head -1; }
child_pid() { pgrep -u "$USER_SVC" -f "$HERE/atv_bridge.py warm" | head -1; }

wait_no_real_play() {
  local n=0
  while pgrep -f "atv_bridge.py play" > /dev/null && [ $n -lt 60 ] && [ $SECONDS -lt $BOUND ]; do sleep 2; n=$((n + 2)); done
  say "real plays running: $(pgrep -fc 'atv_bridge.py play' || true) (waited ${n}s)"
}

start_service() {
  : > "$LOG"
  sudo -n -u "$USER_SVC" setsid nohup nice -n 5 /usr/bin/python3 -I "$HERE/state_service.py" --state-dir "$STATE" --port $PORT \
    --atv-python "$PY" --atv-storage /srv/state/pyatv.conf >> "$LOG" 2>&1 < /dev/null &
  local n=0
  while [ -z "$(svc_pid)" ] && [ $n -lt 20 ]; do sleep 0.5; n=$((n + 1)); done
  n=0   # the service takes a few seconds to start on a Zero W: wait until it answers, or the first list request is lost
  while [ "$(curl -s -m 2 -o /dev/null -w '%{http_code}' "http://127.0.0.1:$PORT/v1/health")" != "200" ] && [ $n -lt 40 ] && [ $SECONDS -lt $BOUND ]; do sleep 1; n=$((n + 1)); done
  say "service pid $(svc_pid), answering after about ${n}s"
}

list_request() { curl -s -m 5 -o /dev/null -w "%{http_code}" "http://127.0.0.1:$PORT/v1/atv/devices"; }

wait_child_ready() {
  local n=0
  while ! grep -q "warm launcher ready" "$LOG" 2>/dev/null && [ $n -lt 45 ] && [ $SECONDS -lt $BOUND ]; do sleep 1; n=$((n + 1)); done
  say "child ready after about ${n}s of waiting; child pid $(child_pid)"
}

mem_line() {
  local sp cp
  sp=$(svc_pid); cp=$(child_pid)
  say "service pid=$sp rss_kb=$(kb "$sp" VmRSS) hwm_kb=$(kb "$sp" VmHWM) pss_kb=$(pss "$sp")"
  if [ -n "$cp" ]; then say "child   pid=$cp rss_kb=$(kb "$cp" VmRSS) hwm_kb=$(kb "$cp" VmHWM) pss_kb=$(pss "$cp")"; else say "child   none"; fi
  say "system: $(grep -E 'MemAvailable' /proc/meminfo | tr -s ' ') ; swap used kB: $(awk '/SwapTotal/ {t=$2} /SwapFree/ {f=$2} END {print t-f}' /proc/meminfo)"
}

mkdir -p "$STATE"; chmod 777 "$STATE"; : > "$LOG"; chmod 666 "$LOG"
wait_no_real_play

say "== round 1: memory, keepalive, stop by SIGTERM"
start_service
say "idle service:"; mem_line
say "list request -> HTTP $(list_request)"
wait_child_ready
say "service plus warm child:"; mem_line
say "two more list requests (keepalives) -> $(list_request) $(list_request); children now: $(pgrep -u "$USER_SVC" -fc "$HERE/atv_bridge.py warm")"
say "a third list request 20 s later must keep the same child:"; c1=$(child_pid); sleep 20; list_request > /dev/null; c2=$(child_pid); say "child before=$c1 after=$c2"
sp=$(svc_pid); say "service log:"; grep -E "warm launcher|scan found" "$LOG" | cut -c1-120; sudo -n kill -TERM "$sp"; sleep 3
say "after SIGTERM to the service: service='$(svc_pid)' child='$(child_pid)' (both empty is the pass)"
[ -n "$(child_pid)" ] && sudo -n kill -9 "$(child_pid)"

say "== round 2: the service is killed (SIGKILL); the child must see the end of its input"
start_service; say "list request -> HTTP $(list_request)"; wait_child_ready; c=$(child_pid)
sp=$(svc_pid); sudo -n kill -9 "$sp"; sleep 3
say "after SIGKILL to the service: service='$(svc_pid)' child='$(child_pid)' (child was $c; empty is the pass)"
[ -n "$(child_pid)" ] && sudo -n kill -9 "$(child_pid)"

say "== round 3: nobody asks again; the child leaves by itself 45 s after the last list request"
start_service; say "list request -> HTTP $(list_request)"; wait_child_ready; t0=$SECONDS
while [ -n "$(child_pid)" ] && [ $((SECONDS - t0)) -lt 70 ] && [ $SECONDS -lt $BOUND ]; do sleep 1; done
say "child gone ${SECONDS}-${t0} = $((SECONDS - t0)) s after it was ready (the idle limit is 45 s from the last request); child='$(child_pid)'"
sleep 1
say "service log lines about the launcher:"; grep -E "warm launcher|scan found" "$LOG" | cut -c1-120
sp=$(svc_pid); [ -n "$sp" ] && sudo -n kill -TERM "$sp"; sleep 2
say "stopped. leftover service='$(svc_pid)' child='$(child_pid)'"
say "done"
