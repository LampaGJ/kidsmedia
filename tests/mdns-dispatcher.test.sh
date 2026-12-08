#!/usr/bin/env bash
# Stub-based functional test of the NetworkManager dispatcher 90-kidsmedia-mdns: fake
# systemctl, logger, systemd-run and flock, a temp /run. Needs bash 5 (EPOCHREALTIME).
#   bash tests/mdns-dispatcher.test.sh
set -u
HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
SRC="$HERE/../rootfs/etc/NetworkManager/dispatcher.d/90-kidsmedia-mdns"
T=$(mktemp -d)
mkdir "$T/bin"
pass=0; fail=0
check() { # check <desc> <expected> <actual>
    if [ "$2" = "$3" ]; then pass=$((pass+1)); echo "PASS  $1"; else fail=$((fail+1)); echo "FAIL  $1 (want '$2', got '$3')"; fi
}
count() { local n; n=$(grep -c "$1" "$T/calls" 2>/dev/null); echo "${n:-0}"; }

for cmd in systemctl logger systemd-run; do
    printf '#!/bin/bash\necho "%s $*" >> "%s/calls"\n' "$cmd" "$T" > "$T/bin/$cmd"
done
printf '#!/bin/bash\nexit 0\n' > "$T/bin/flock"
chmod +x "$T/bin/"*
sed -e "s#/run/kidsmedia-mdns#$T/kidsmedia-mdns#g" "$SRC" > "$T/d.sh"
dd() { "$BASH" "$T/d.sh" "$@"; }
export PATH="$T/bin:$PATH"

dd wlan0 up
check "wlan0 up starts a worker" 1 "$(count '^systemd-run')"
dd eth0 up
dd wlan0 pre-up
dd wlan0 dhcp6-change
check "other interfaces and other actions are ignored" 1 "$(count '^systemd-run')"
CONNECTION_ID=KidsMedia-Hotspot dd "" connectivity-change
dd wlan0 down
dd wlan0 dhcp4-change
check "connectivity-change, down and dhcp4-change each ask for a worker" 4 "$(count '^systemd-run')"
check "the worker unit has one fixed name (a second one cannot start)" 4 "$(count '^systemd-run.*--unit=kidsmedia-mdns-refresh')"
check "the stamp holds the newest event" dhcp4-change "$(sed -n 's/.* event=\([^ ]*\) .*/\1/p' "$T/kidsmedia-mdns.stamp")"
CONNECTION_ID=KidsMedia-Hotspot dd wlan0 up
check "the stamp names the connection (hotspot switch is visible in the log)" KidsMedia-Hotspot "$(sed -n 's/.*connection=\([^ ]*\).*/\1/p' "$T/kidsmedia-mdns.stamp")"
check "the dispatcher itself never restarts avahi" 0 "$(count '^systemctl')"

: > "$T/calls"
sed -i.bak 's/^WINDOW=5/WINDOW=1/' "$T/d.sh"
dd --worker
check "a burst ends in exactly one avahi restart" 1 "$(count '^systemctl restart avahi-daemon')"
check "the restart is logged under the kidsmedia-mdns tag" 1 "$(count '^logger -t kidsmedia-mdns')"

: > "$T/calls"
printf '#!/bin/bash\necho "systemctl $*" >> "%s/calls"\nsleep 1\n' "$T" > "$T/bin/systemctl"
( sleep 1.5; dd wlan0 dhcp4-change ) &
dd --worker
wait
check "an event during the restart earns one more restart" 2 "$(count '^systemctl restart avahi-daemon')"

echo "$pass passed, $fail failed"
rm -rf "$T"
[ "$fail" -eq 0 ]
