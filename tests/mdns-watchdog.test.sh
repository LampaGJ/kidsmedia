#!/usr/bin/env bash
# Stub-based functional test of rootfs/usr/local/bin/mdns-watchdog: fake ip, systemctl,
# logger and mdns-probe, a temp /run. Runs on a Mac or the Pi; needs nothing installed.
#   bash tests/mdns-watchdog.test.sh
set -u
HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
SRC="$HERE/../rootfs/usr/local/bin/mdns-watchdog"
T=$(mktemp -d)
mkdir "$T/bin" "$T/run"
pass=0; fail=0
check() { # check <desc> <expected> <actual>
    if [ "$2" = "$3" ]; then pass=$((pass+1)); echo "PASS  $1"; else fail=$((fail+1)); echo "FAIL  $1 (want '$2', got '$3')"; fi
}

cat > "$T/bin/ip" <<'EOS'
#!/bin/bash
T="$(dirname "$(dirname "$0")")"
a=$(cat "$T/addr" 2>/dev/null)
[ -n "$a" ] && echo "2: wlan0    inet $a/24 brd 192.168.68.255 scope global dynamic wlan0"
exit 0
EOS
printf '#!/bin/bash\necho "$*" >> "%s/log"\n' "$T" > "$T/bin/logger"
printf '#!/bin/bash\nexit 0\n' > "$T/bin/flock"
cat > "$T/bin/systemctl" <<'EOS'
#!/bin/bash
T="$(dirname "$(dirname "$0")")"
case "$1" in
  is-active) [ -f "$T/avahi_active" ] ;;
  restart) echo "restart $2" >> "$T/restarts"; touch "$T/avahi_active"; [ -f "$T/heal" ] && echo ok > "$T/probe_mode" ;;
esac
EOS
cat > "$T/bin/mdns-probe" <<'EOS'
#!/bin/bash
T="$(dirname "$(dirname "$0")")"
case "$(cat "$T/probe_mode")" in
  ok)     echo "answered=$2"; exit 0 ;;
  stale)  echo "answered=10.42.0.1"; exit 1 ;;
  silent) echo "answered=none"; exit 2 ;;
esac
EOS
chmod +x "$T/bin/"*
export PATH="$T/bin:$PATH"
export KIDSMEDIA_MDNS_RUN="$T/run" KIDSMEDIA_MDNS_PROBE="$T/bin/mdns-probe" KIDSMEDIA_MDNS_RETRY_PAUSE=0 KIDSMEDIA_MDNS_SETTLE=0

run() { "$BASH" "$SRC"; }
field() { sed -n "s/.* $1=\\([^ ]*\\).*/\\1/p" "$T/run/kidsmedia-mdns.status"; }
restarts() { [ -f "$T/restarts" ] && wc -l < "$T/restarts" | tr -d ' ' || echo 0; }

echo 192.168.68.54 > "$T/addr"; touch "$T/avahi_active"; echo ok > "$T/probe_mode"
run
check "healthy: state ok" ok "$(field state)"
check "healthy: address recorded" 192.168.68.54 "$(field addr)"
check "healthy: no restart" 0 "$(restarts)"
check "status line has ts" 1 "$(grep -c '^ts=[0-9]* ' "$T/run/kidsmedia-mdns.status")"

echo 10.42.0.1 > "$T/addr"; echo stale > "$T/probe_mode"; touch "$T/heal"
run
check "stale address, restart heals: state healed" healed "$(field state)"
check "stale address: one restart" 1 "$(restarts)"
check "fails reset after heal" 0 "$(field fails)"

rm -f "$T/heal" "$T/restarts"; echo silent > "$T/probe_mode"
run; check "unfixable 1: restarted-failing, fails=1" "restarted-failing/1" "$(field state)/$(field fails)"
run; run
check "unfixable 3: fails=3 after three runs" 3 "$(field fails)"
check "restart on each of the first 3 failures" 3 "$(restarts)"
run
check "4th failing run: no restart (thinned), state failing" "failing/4/3" "$(field state)/$(field fails)/$(restarts)"
check "logs that it will not reboot" yes "$(grep -q 'never reboots' "$T/log" && echo yes || echo no)"
for _ in 5 6 7 8 9; do run; done
check "runs 5-9: still no restart" 3 "$(restarts)"
run
check "10th failing run: restart again" 4 "$(restarts)"
check "script never calls reboot or poweroff" 0 "$(grep -v '^ *#' "$SRC" | grep -Ec '(^|[ ;|&])(reboot|poweroff|shutdown|systemctl reboot)( |$)')"

echo ok > "$T/probe_mode"
run
check "recovers by itself: state healed, fails 0" "healed/0" "$(field state)/$(field fails)"
run
check "next run: ok" ok "$(field state)"

rm -f "$T/avahi_active" "$T/restarts"
run
check "avahi inactive: restarted and state healed" "healed/1" "$(field state)/$(restarts)"

: > "$T/addr"
run
check "no address on wlan0: idle, no restart" "idle/1" "$(field state)/$(restarts)"

echo "$pass passed, $fail failed"
rm -rf "$T"
[ "$fail" -eq 0 ]
