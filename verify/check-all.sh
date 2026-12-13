#!/usr/bin/env bash
# Verify every kidsmedia hardening invariant. Run on the Pi.
# Written against the FINAL target state, so it fails red before the work and
# passes only once the overlay lands. Exit 0 only if all checks pass.
FAILED=0
ck() { # ck <description> <command...>
  local desc="$1"; shift
  if "$@" >/dev/null 2>&1; then
    echo "PASS  $desc"
  else
    echo "FAIL  $desc"
    FAILED=1
  fi
}

# Match a mount option as a whole comma-delimited field.
#
# Do NOT use `grep -w ro` here. Option strings contain `errors=remount-ro`, and
# `-` is a non-word character, so `-w` matches the trailing `ro` and the check
# passes against a read-WRITE filesystem. That false positive would silently
# validate the two changes this whole exercise depends on.
opt() { # opt <mountpoint> <option>
  findmnt -no VFS-OPTIONS "$1" 2>/dev/null | grep -qE "(^|,)$2(,|\$)"
}

echo "--- partitions ---"
ck "sda2 is exFAT labelled KidsMedia" sh -c '[ "$(lsblk -no LABEL /dev/sda2)" = KidsMedia ]'
ck "sda3 is ext4 labelled kidsstate"  sh -c '[ "$(lsblk -no LABEL /dev/sda3)" = kidsstate ]'
ck "sda3 is 16GiB"                    sh -c '[ "$(lsblk -bno SIZE /dev/sda3)" = 17179869184 ]'

echo "--- mounts ---"
ck "library is mounted"        mountpoint -q /srv/media
ck "library is READ-ONLY"      opt /srv/media ro
ck "state is mounted"          mountpoint -q /srv/state
ck "state is read-write"       opt /srv/state rw
ck "state is its own mount"    sh -c '[ "$(findmnt -no TARGET /srv/state)" = /srv/state ]'
ck "media root is the library" sh -c '[ "$(findmnt -no SOURCE /srv/media)" = /dev/sda2 ]'

echo "--- services ---"
ck "minidlna active"            systemctl is-active --quiet minidlna
ck "nginx active"               systemctl is-active --quiet nginx
ck "minidlna db on state part"  sh -c 'grep -q "^db_dir=/srv/state/minidlna" /etc/minidlna.conf'
ck "minidlna db file exists"    test -f /srv/state/minidlna/files.db
ck "cloud-init disabled"        test -f /etc/cloud/cloud-init.disabled

echo "--- write reduction ---"
ck "journald volatile"          sh -c 'grep -qr "^Storage=volatile" /etc/systemd/journald.conf.d/'
ck "journald not on disk"       sh -c '[ ! -d /var/log/journal ] || [ -z "$(ls -A /var/log/journal 2>/dev/null)" ]'

echo "--- shutdown button ---"
ck "gpio-shutdown configured"   sh -c 'grep -q "^dtoverlay=gpio-shutdown" /boot/firmware/config.txt'
# A bare "gpio" match would pass on the SoC's own gpio node, which is always
# present. Match the input device the gpio-keys driver actually registers.
ck "gpio-keys input registered" sh -c 'cat /sys/class/input/*/name 2>/dev/null | grep -qi "gpio.*key\|shutdown"'

echo "--- web ui ---"
WEB=http://127.0.0.1
# First media path listed in library.json, percent-encoded; a Range request
# for it must come back 206 or seeking in Infuse and <video> is broken.
media_range_ok() {
  local p
  p=$(curl -fsS -m 10 "$WEB/data/library.json" | python3 -c 'import sys, json, urllib.parse as u
d = json.load(sys.stdin)
f = d["movies"][0]["files"][0]["path"] if d["movies"] else d["shows"][0]["seasons"][0]["episodes"][0]["path"]
print(u.quote(f))') || return 1
  [ "$(curl -s -m 10 -o /dev/null -w '%{http_code}' -H 'Range: bytes=0-99' "$WEB/media/$p")" = 206 ]
}
library_json_ok() {
  curl -fsS -m 10 "$WEB/data/library.json" | python3 -c 'import sys, json
d = json.load(sys.stdin)
assert d["version"] == 1 and (d["movies"] or d["shows"])'
}
ck "stock nginx default site is gone"    test ! -e /etc/nginx/sites-enabled/default
ck "kidsmedia nginx site is enabled"     test -L /etc/nginx/sites-enabled/kidsmedia
ck "nginx serves the app at /"           sh -c "curl -fsS -m 5 $WEB/ | grep -q KidsMedia"
ck "/healthz answers ok"                 sh -c "[ \"\$(curl -fsS -m 5 $WEB/healthz)\" = ok ]"
ck "/data/library.json is valid JSON"    library_json_ok
ck "Range request to a media file is 206" media_range_ok
ck "dotfiles are not served"             sh -c "[ \"\$(curl -s -m 5 -o /dev/null -w '%{http_code}' $WEB/media/.kidsmedia/library.json)\" = 404 ]"

echo "--- state and one address (docs/state-api.md, docs/one-address.md) ---"
mdns_status_fresh() { # the watchdog rewrites this file every 60 s; older than 180 s means it stopped
  local f=/run/kidsmedia-mdns.status
  [ -f "$f" ] && [ $(( $(date +%s) - $(stat -c %Y "$f") )) -lt 180 ]
}
ck "kidsmedia-state active"               systemctl is-active --quiet kidsmedia-state
ck "/state/v1/health answers ok"          sh -c "curl -fsS -m 5 $WEB/state/v1/health | grep -q '\"ok\":true'"
ck "state dir is owned by kidsmediastate" sh -c '[ "$(stat -c %U:%a /srv/state/kidsmedia)" = kidsmediastate:750 ]'
ck "avahi-daemon active"                  systemctl is-active --quiet avahi-daemon
ck "avahi host name is kidsmedia"         sh -c 'grep -q "^host-name=kidsmedia$" /etc/avahi/avahi-daemon.conf'
ck "mDNS dispatcher script is executable" test -x /etc/NetworkManager/dispatcher.d/90-kidsmedia-mdns
ck "mDNS watchdog timer active"           systemctl is-active --quiet kidsmedia-mdns-watchdog.timer
ck "mDNS watchdog status is fresh (<180 s)" mdns_status_fresh
ck "mDNS watchdog says ok or healed"      sh -c 'grep -Eq " state=(ok|healed) " /run/kidsmedia-mdns.status'

echo "--- apple tv hand-off (docs/apple-tv.md; read-only: nothing here ever plays anything) ---"
ATVPY=/opt/kidsmedia-atv/venv/bin/python
run_as_state() { # the bridge runs as the service's user
  if [ "$(id -u)" = 0 ]; then runuser -u kidsmediastate -- "$@"; else sudo -n -u kidsmediastate "$@"; fi
}
atv_venv_current() { # the venv was built from the requirements file that is deployed now
  [ "$(sha256sum /opt/kidsmedia/tools/atv-requirements.txt | cut -d' ' -f1)" = "$(cat /opt/kidsmedia-atv/requirements.sha256)" ]
}
atv_scan_ok() { # a real scan: read-only, about 20 s on a Zero W
  run_as_state timeout 60 nice -n 19 $ATVPY -I /opt/kidsmedia/tools/atv_bridge.py scan --json | python3 -c 'import sys, json
d = json.load(sys.stdin)
assert d["ok"] is True and isinstance(d["devices"], list)
for x in d["devices"]:
    assert set(x) == {"id", "name", "model", "address", "ready", "reason"}'
}
atv_devices_ok() { # answers at once from the cache; may start one background scan, which is read-only
  curl -fsS -m 5 "$WEB/state/v1/atv/devices" | python3 -c 'import sys, json
d = json.load(sys.stdin)
assert d["ok"] is True and isinstance(d["scanning"], bool) and isinstance(d["devices"], list)'
}
atv_nginx_ok() { # the two routes wait longer than the rest of /state/ (a launch can take 40 s)
  grep -A20 'location /state/v1/atv/' /etc/nginx/sites-available/kidsmedia | grep -q 'proxy_read_timeout 60s'
}
ck "pyatv venv exists ($ATVPY)"            test -x $ATVPY
ck "pyatv imports in the venv"             $ATVPY -c 'import pyatv'
ck "companion_min imports without pyatv"   run_as_state $ATVPY -I -c 'import sys; sys.path.insert(0, "/opt/kidsmedia/tools"); import companion_min; companion_min.load_crypto(); assert "pyatv" not in sys.modules'
ck "venv matches tools/atv-requirements.txt" atv_venv_current
ck "atv_bridge.py scan --json parses"      atv_scan_ok
ck "/state/v1/atv/devices answers"         atv_devices_ok
ck "nginx gives /state/v1/atv/ a 60 s read timeout" atv_nginx_ok
ck "state unit allows netlink and 160M"    sh -c 'grep -q "^RestrictAddressFamilies=.*AF_NETLINK" /etc/systemd/system/kidsmedia-state.service && grep -q "^MemoryMax=160M" /etc/systemd/system/kidsmedia-state.service'
# The pairing file is optional (the owner adds it), but when it exists it must be private to the service.
if [ -e /srv/state/pyatv.conf ]; then
  ck "pairing file is kidsmediastate:600"  sh -c '[ "$(stat -c %U:%a /srv/state/pyatv.conf)" = kidsmediastate:600 ]'
else
  echo "SKIP  no pairing file yet (tools/atv-credentials.sh)"
fi

echo "--- https (docs/https.md; optional: skipped until tools/make-local-ca.sh --deploy has run) ---"
TLSD=/etc/ssl/kidsmedia
if [ ! -s $TLSD/server.crt ]; then
  echo "SKIP  https is not set up (no $TLSD/server.crt)"
else
  SECURE=https://kidsmedia.local
  tls() { curl -fsS -m 10 --cacert $TLSD/ca.crt --resolve kidsmedia.local:443:127.0.0.1 "$@"; }
  tls_site_drift() { # both site files must agree from the server_name line on
    diff <(sed '1,/^    server_name _;/d' /etc/nginx/sites-available/kidsmedia) \
         <(sed '1,/^    server_name _;/d' /etc/nginx/sites-available/kidsmedia-tls)
  }
  tls_range_ok() {
    local p
    p=$(curl -fsS -m 10 "$WEB/data/library.json" | python3 -c 'import sys, json, urllib.parse as u
d = json.load(sys.stdin)
f = d["movies"][0]["files"][0]["path"] if d["movies"] else d["shows"][0]["seasons"][0]["episodes"][0]["path"]
print(u.quote(f))') || return 1
    [ "$(tls -o /dev/null -w '%{http_code}' -H 'Range: bytes=0-99' "$SECURE/media/$p")" = 206 ]
  }
  ck "https site is enabled"                   test -L /etc/nginx/sites-enabled/kidsmedia-tls
  ck "nginx listens on 0.0.0.0:443"            sh -c "ss -ltn | grep -qE '0\\.0\\.0\\.0:443 '"
  ck "server.key is root:www-data 640"         sh -c '[ "$(stat -c %U:%G:%a /etc/ssl/kidsmedia/server.key)" = root:www-data:640 ]'
  ck "the CA private key is not on the Pi"     sh -c '! ls /etc/ssl/kidsmedia | grep -q "ca\.key"'
  ck "server cert chains to the KidsMedia Local CA" openssl verify -CAfile $TLSD/ca.crt -purpose sslserver $TLSD/server.crt
  ck "server cert valid for 30 more days"      openssl x509 -in $TLSD/server.crt -noout -checkend 2592000
  ck "server cert names 10.42.0.1 (hotspot)"   sh -c "openssl x509 -in $TLSD/server.crt -noout -ext subjectAltName | grep -q 'IP Address:10.42.0.1'"
  ck "https / answers"                         sh -c "curl -fsS -m 10 --cacert $TLSD/ca.crt --resolve kidsmedia.local:443:127.0.0.1 https://kidsmedia.local/ | grep -q KidsMedia"
  ck "https /healthz answers ok"               sh -c "[ \"\$(curl -fsS -m 10 --cacert $TLSD/ca.crt --resolve kidsmedia.local:443:127.0.0.1 https://kidsmedia.local/healthz)\" = ok ]"
  ck "https /state/v1/health answers ok"       sh -c "curl -fsS -m 10 --cacert $TLSD/ca.crt --resolve kidsmedia.local:443:127.0.0.1 https://kidsmedia.local/state/v1/health | grep -q '\"ok\":true'"
  ck "https Range request to media is 206"     tls_range_ok
  ck "no HSTS header on https"                 sh -c "! curl -fsS -m 10 --cacert $TLSD/ca.crt --resolve kidsmedia.local:443:127.0.0.1 -D - -o /dev/null https://kidsmedia.local/ | grep -qi '^strict-transport-security'"
  ck "http does not redirect to https"         sh -c "! curl -s -m 5 -D - -o /dev/null $WEB/ | grep -qi '^location:'"
  ck "https site matches the port 80 site (no drift)" tls_site_drift
fi

echo "--- overlay (Task 9; expected to FAIL until then) ---"
ck "root is read-only"          opt / ro
ck "overlay active"             sh -c '[ "$(raspi-config nonint get_overlay_now)" = 0 ]'

echo "---"
[ $FAILED -eq 0 ] && echo "ALL CHECKS PASSED" || echo "SOME CHECKS FAILED"
exit $FAILED
