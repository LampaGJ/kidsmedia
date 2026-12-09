#!/usr/bin/env bash
# HTTPS verification for the KidsMedia Pi (issue #39). Run on the Mac, not the Pi.
#
#   verify/verify-https.sh baseline <dir>     save the plain-http responses (run BEFORE any nginx change)
#   verify/verify-https.sh check [<dir>]      every https check; with <dir>, also diff http against the baseline
#   verify/verify-https.sh cpu                CPU on the Pi while one video streams: http, https (ChaCha20), https (AES-GCM)
#
# Exit 0 only if every check passes (check). The CA lives in ~/.kidsmedia-ca (never in the repo).
# Needs: curl, openssl, python3, ssh to the Pi (deploy.conf, same as deploy.sh).
set -uo pipefail

HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
# shellcheck source=/dev/null
[ -r "$HERE/deploy.conf" ] && . "$HERE/deploy.conf"
PI_HOST="${KIDSMEDIA_HOST:?KIDSMEDIA_HOST not set (deploy.conf)}"
PI_IP="${PI_HOST#*@}"
NAME=kidsmedia.local
CA_DIR="${KIDSMEDIA_CA_DIR:-$HOME/.kidsmedia-ca}"
CA="$CA_DIR/ca.crt"
SRV="$CA_DIR/server.crt"
OSSL="${OPENSSL:-/opt/homebrew/bin/openssl}"
[ -x "$OSSL" ] || OSSL=openssl
HTTP="http://$NAME"
HTTPS="https://$NAME"

pi()   { ssh -o IdentityAgent=none -o IdentitiesOnly=yes -o ConnectTimeout=10 -i "$HOME/.ssh/id_ed25519" "$PI_HOST" "$@"; }
# --resolve pins kidsmedia.local to the Pi's address: the name and the SNI stay as a device sends them, but the
# check does not wait on this Mac's mDNS lookup (about 5 s per call here, http and https alike).
RESOLVE=(--resolve "$NAME:80:$PI_IP" --resolve "$NAME:443:$PI_IP")
tls()  { curl -sS -m 20 "${RESOLVE[@]}" --cacert "$CA" "$@"; }
plain() { curl -s -m 20 "${RESOLVE[@]}" "$@"; }
sha()  { shasum -a 256 | cut -d' ' -f1; }

FAILED=0; PASSED=0
ck() { # ck <description> <command...>
  local desc="$1"; shift
  if "$@" >/dev/null 2>&1; then echo "PASS  $desc"; PASSED=$((PASSED+1)); else echo "FAIL  $desc"; FAILED=$((FAILED+1)); fi
}

# first media file in the library, percent-encoded
media_path() {
  plain "$HTTP/data/library.json" | python3 -I -c 'import sys, json, urllib.parse as u
d = json.load(sys.stdin)
f = d["movies"][0]["files"][0]["path"] if d["movies"] else d["shows"][0]["seasons"][0]["episodes"][0]["path"]
print(u.quote(f))'
}

# The plain-http probes. Headers (minus Date) and a body hash per path.
HTTP_PATHS=("/" "/healthz" "/manifest.webmanifest" "/data/library.json" "/state/v1/health" "/media/.kidsmedia/library.json")
slug() { printf '%s' "$1" | tr '/.' '__'; }
capture_http() { # capture_http <dir>
  local d="$1" p s m
  mkdir -p "$d"
  for p in "${HTTP_PATHS[@]}"; do
    s="$(slug "$p")"
    plain -D - -o "$d/body$s" "$HTTP$p" | tr -d '\r' | grep -vi '^date:' | sort > "$d/headers$s"
    sha < "$d/body$s" > "$d/sha$s"
    rm -f "$d/body$s"
  done
  # a Range request for the first media file: status line, length headers and the bytes
  m="$(media_path)"
  plain -D - -H 'Range: bytes=0-99999' -o "$d/rangebody" "$HTTP/media/$m" | tr -d '\r' | grep -vi '^date:' | sort > "$d/headers_range"
  sha < "$d/rangebody" > "$d/sha_range"
  rm -f "$d/rangebody"
}

case "${1:-check}" in
baseline)
  dir="${2:?usage: baseline <dir>}"
  capture_http "$dir"
  echo "baseline saved in $dir ($(ls "$dir" | wc -l | tr -d ' ') files)"
  exit 0 ;;
esac

# ---------------------------------------------------------------- cpu mode --
if [ "${1:-}" = cpu ]; then
  M="$(media_path)"
  # Mean CPU busy % (100 - idle) and nginx's own %CPU over 6 one-second top samples (the first sample is
  # an average since boot and is dropped), while the Mac pulls a 24 MB range of one movie: paced at
  # 1.5 MB/s (a high-bitrate 1080p movie) or unpaced.
  sample() { # sample <label> <command...>   (runs the command in the background while the Pi is sampled)
    local label="$1"; shift
    "$@" >/dev/null 2>&1 &
    local cpid=$!
    sleep 3
    local out; out="$(pi 'top -b -d 1 -n 7 | grep -E "^%Cpu|nginx"' 2>/dev/null)"
    kill "$cpid" 2>/dev/null; wait "$cpid" 2>/dev/null
    printf '%s\n' "$out" | python3 -I -c '
import sys, re
label = sys.argv[1]
busy, ng, cur = [], [], 0.0
for line in sys.stdin:
    if line.startswith("%Cpu"):
        m = re.search(r"([0-9.]+) id", line)
        if m: busy.append(100.0 - float(m.group(1)))
        ng.append(cur); cur = 0.0
    elif "nginx" in line:
        try: cur += float(line.split()[8].replace(",", "."))
        except Exception: pass
ng.append(cur)
ng = ng[2:]                      # nginx rows follow their %Cpu line: drop the boot-average block
busy = busy[1:]
print("%-30s cpu busy %5.1f %%   nginx %5.1f %%   (%d samples)" % (label, sum(busy)/max(len(busy),1), sum(ng)/max(len(ng),1), len(busy)))
' "$label"
  }
  # The first read of a range comes off the T7 over USB (extra CPU for the USB stack); later reads hit the Pi's
  # page cache. So the range is read once first (warm-up, not measured), and each variant runs twice, in
  # the order http, ChaCha20, AES-GCM, http, ChaCha20, AES-GCM, so a cache or Wi-Fi drift shows up as a spread.
  # The unpaced stream asks for 120 MB so it is still running while the Pi is sampled.
  stream_http()  { local r="$1"; shift; plain -m 16 "$@" -o /dev/null -r "0-$r" "$HTTP/media/$M"; }
  stream_tls()   { local c="$1" r="$2"; shift 2; tls -m 16 "$@" -o /dev/null -r "0-$r" --tls13-ciphers "$c" "$HTTPS/media/$M"; }
  echo "warm-up read (not measured)"; plain -m 90 -o /dev/null -r 0-119999999 "$HTTP/media/$M"
  for mode in paced unpaced; do
    lim=(); R=119999999
    if [ "$mode" = paced ]; then lim=(--limit-rate 1500k); R=23999999; fi
    echo "--- $mode stream ---"
    sample "idle (no stream)" sleep 9
    for round in 1 2; do
      sample "http ($mode) #$round"              stream_http "$R" "${lim[@]}"
      sample "https ChaCha20 ($mode) #$round"    stream_tls TLS_CHACHA20_POLY1305_SHA256 "$R" "${lim[@]}"
      sample "https AES-128-GCM ($mode) #$round" stream_tls TLS_AES_128_GCM_SHA256 "$R" "${lim[@]}"
    done
  done
  exit 0
fi

# ------------------------------------------------------------- check mode --
BASE="${2:-}"

mode_is() { [ "$(stat -f %Lp "$1")" = "$2" ]; }
cert_days_ok() {
  python3 -I -c "
import subprocess, sys, datetime as d
o = subprocess.run(['$OSSL','x509','-in','$SRV','-noout','-startdate','-enddate'],capture_output=True,text=True).stdout
v = dict(l.split('=',1) for l in o.split('\n') if '=' in l)
f = lambda s: d.datetime.strptime(' '.join(s.split()[:-1]), '%b %d %H:%M:%S %Y')
sys.exit(0 if (f(v['notAfter']) - f(v['notBefore'])).days <= 800 else 1)"
}
x509has() { "$OSSL" x509 -in "$1" -noout "${@:3}" | grep -q -- "$2"; }
no_private_key_in_repo() {
  ! grep -rIl 'BEGIN .*PRIVATE KEY' "$HERE" --exclude-dir=.git --exclude-dir=node_modules --exclude-dir=claudedocs --exclude-dir=reports --exclude=verify-https.sh 2>/dev/null | grep -q .
}

echo "--- certificate files (Mac) ---"
ck "CA certificate exists"                          test -f "$CA"
ck "CA directory is mode 700"                       mode_is "$CA_DIR" 700
ck "CA private key is mode 600"                     mode_is "$CA_DIR/ca.key" 600
ck "server cert verifies against the CA (sslserver)" "$OSSL" verify -CAfile "$CA" -purpose sslserver "$SRV"
san="$("$OSSL" x509 -in "$SRV" -noout -ext subjectAltName 2>/dev/null)"
for want in "DNS:kidsmedia.local" "DNS:kidsmedia" "IP Address:10.42.0.1" "IP Address:192.168.68.54"; do
  ck "SAN has $want" grep -q "$want" <<<"$san"
done
ck "server key is ECDSA P-256"                      x509has "$SRV" prime256v1 -text
ck "server cert is CA:FALSE"                        x509has "$SRV" 'CA:FALSE' -ext basicConstraints
ck "server cert has serverAuth"                     x509has "$SRV" 'TLS Web Server Authentication' -ext extendedKeyUsage
ck "server cert has digitalSignature"               x509has "$SRV" 'Digital Signature' -ext keyUsage
ck "server cert validity <= 800 days"               cert_days_ok
ck "server cert valid for 30 more days"             "$OSSL" x509 -in "$SRV" -noout -checkend $((30*86400))
ck "CA is named KidsMedia Local CA"                 x509has "$CA" 'KidsMedia Local CA' -subject
ck "CA is a CA with a 10 year life"                 "$OSSL" x509 -in "$CA" -noout -checkend $((9*365*86400))
ck "docs/KidsMedia-Local-CA.crt equals the CA"      cmp -s "$CA" "$HERE/docs/KidsMedia-Local-CA.crt"
ck "no private key anywhere in the repo tree"       no_private_key_in_repo

echo "--- the Pi: listeners and files ---"
ck "ssh to the Pi works"                            pi true
ck "nginx listens on 0.0.0.0:443 (all interfaces)"  bash -c "$(declare -f pi); PI_HOST='$PI_HOST'; pi 'ss -ltn' | grep -qE '0\\.0\\.0\\.0:443 '"
ck "nginx listens on 0.0.0.0:80 (unchanged)"        bash -c "$(declare -f pi); PI_HOST='$PI_HOST'; pi 'ss -ltn' | grep -qE '0\\.0\\.0\\.0:80 '"
ck "server.key on the Pi is root:www-data 640"      bash -c "$(declare -f pi); PI_HOST='$PI_HOST'; [ \"\$(pi 'sudo stat -c %U:%G:%a /etc/ssl/kidsmedia/server.key')\" = root:www-data:640 ]"
ck "no CA key on the Pi"                            bash -c "$(declare -f pi); PI_HOST='$PI_HOST'; ! pi 'sudo ls /etc/ssl/kidsmedia' | grep -q 'ca.key'"
ck "nginx -t passes on the Pi"                      pi 'sudo nginx -t'

echo "--- https responses (curl --cacert) ---"
http_code() { "$@" -o /dev/null -w '%{http_code}'; }
is() { [ "$1" = "$2" ]; }
ck "https://kidsmedia.local/ is 200"                is "$(http_code tls "$HTTPS/")" 200
ck "https://<ip>/ is 200 (IP is in the SAN)"        is "$(http_code tls "https://$PI_IP/")" 200
ck "https /healthz is ok"                           is "$(tls "$HTTPS/healthz")" ok
ck "https /state/v1/health is ok"                   grep -q '"ok":true' <(tls "$HTTPS/state/v1/health")
ck "https /manifest.webmanifest has its type"       grep -qi '^content-type: application/manifest+json' <(tls -D - -o /dev/null "$HTTPS/manifest.webmanifest" | tr -d '\r')
ck "https /data/library.json is valid, version 1"   python3 -I -c 'import sys,json; assert json.load(sys.stdin)["version"]==1' < <(tls "$HTTPS/data/library.json")
ck "https dotfiles are 404"                         is "$(http_code tls "$HTTPS/media/.kidsmedia/library.json")" 404
ck "https /data/cache.json stays private (404)"     is "$(http_code tls "$HTTPS/data/cache.json")" 404
no_hsts() { ! "$@" -D - -o /dev/null | grep -qi '^strict-transport-security'; }
ck "HSTS is NOT set on https"                       no_hsts tls "$HTTPS/"
ck "HSTS is NOT set on http"                        no_hsts plain "$HTTP/"
http_no_redirect() { local h; h="$(plain -D - -o /dev/null "$HTTP/" | tr -d '\r')"; head -1 <<<"$h" | grep -q ' 200' && ! grep -qi '^location:' <<<"$h"; }
ck "http / is 200 with no redirect"                 http_no_redirect

same_bytes() { # same_bytes <path>: http and https send the same body
  [ "$(plain "$HTTP$1" | sha)" = "$(tls "$HTTPS$1" | sha)" ]
}
same_headers() { # same_headers <path>: the same headers, apart from Date (and the validators of a file that changed in between)
  [ "$(plain -D - -o /dev/null "$HTTP$1" | tr -d '\r' | grep -viE '^(date|etag|last-modified):' | sort)" = "$(tls -D - -o /dev/null "$HTTPS$1" | tr -d '\r' | grep -viE '^(date|etag|last-modified):' | sort)" ]
}
for p in "${HTTP_PATHS[@]}"; do
  ck "http and https send the same body for $p"    same_bytes "$p"
  ck "http and https send the same headers for $p" same_headers "$p"
done
ck "the port 80 site file on the Pi equals the repo copy (not edited)" bash -c "$(declare -f pi); PI_HOST='$PI_HOST'; [ \"\$(pi 'sudo md5sum < /etc/nginx/sites-available/kidsmedia')\" = \"\$(md5 -q '$HERE/rootfs/etc/nginx/sites-available/kidsmedia')  -\" ]"

echo "--- video Range over https ---"
M="$(media_path)"
ck "https Range 0-99999 is 206"                     is "$(tls -H 'Range: bytes=0-99999' -o /dev/null -w '%{http_code}' "$HTTPS/media/$M")" 206
ck "https Content-Range is bytes 0-99999/<size>"    grep -qiE '^content-range: bytes 0-99999/[0-9]+' <(tls -D - -o /dev/null -H 'Range: bytes=0-99999' "$HTTPS/media/$M" | tr -d '\r')
ck "https bytes 0-99999 equal the http bytes"       is "$(tls -H 'Range: bytes=0-99999' "$HTTPS/media/$M" | sha)" "$(plain -H 'Range: bytes=0-99999' "$HTTP/media/$M" | sha)"
ck "https mid-file Range is 206 with 100 bytes"     is "$(tls -H 'Range: bytes=5000000-5000099' "$HTTPS/media/$M" | wc -c | tr -d ' ')" 100
ck "https bytes at 5000000 equal the http bytes"    is "$(tls -H 'Range: bytes=5000000-5099999' "$HTTPS/media/$M" | sha)" "$(plain -H 'Range: bytes=5000000-5099999' "$HTTP/media/$M" | sha)"

echo "--- state service over https: origin and identity ---"
# The body is deliberately empty, so no profile is ever written: a write that passes the origin check is then
# refused for its body (400), a write that fails it is refused first (403).
put() { local scheme="$1" origin="$2"; local base="$HTTP"; local c=(plain); [ "$scheme" = https ] && base="$HTTPS" && c=(tls)
  "${c[@]}" -X PUT -H "Origin: $origin" -H 'Content-Type: application/json' -d '{}' -o /dev/null -w '%{http_code}' "$base/state/v1/profiles/d-0000000000"; }
ck "same-origin https write passes the origin check (400 on the empty body, not 403)" is "$(put https "https://$NAME")" 400
ck "cross-origin https write is refused (403)"      is "$(put https https://evil.example)" 403
ck "same-origin http write still passes the origin check (400, not 403)" is "$(put http "http://$NAME")" 400
ck "profile list is identical over http and https"  is "$(plain "$HTTP/state/v1/profiles" | sha)" "$(tls "$HTTPS/state/v1/profiles" | sha)"
ck "whoami over https reaches the service (400 on an empty fingerprint)" is "$(http_code tls "$HTTPS/state/v1/whoami?fp=")" 400

echo "--- TLS handshake (openssl s_client) ---"
# s_client is the macOS LibreSSL one: the Homebrew OpenSSL binaries get "No route to host" on the LAN from
# this shell (macOS local-network privacy), curl and /usr/bin/openssl do not. The hotspot name is checked
# offline with OpenSSL 3 (verify -verify_ip), because this Mac cannot join the hotspot.
SCL=/usr/bin/openssl
scl() { "$SCL" s_client -connect "$PI_IP:443" -servername "$NAME" "$@" </dev/null 2>&1; }
sc="$(scl -CAfile "$CA")"
ck "s_client: Verify return code 0 (chain verifies against the CA)" grep -q 'Verify return code: 0 (ok)' <<<"$sc"
ck "s_client: chain is kidsmedia.local <- KidsMedia Local CA"       grep -q 'i:/CN=KidsMedia Local CA' <<<"$sc"
ck "s_client: TLS 1.3 negotiated by default"        grep -qE 'Protocol *: TLSv1.3' <<<"$sc"
ck "s_client: TLS 1.2 also accepted"                grep -qE 'Protocol *: TLSv1.2' <(scl -tls1_2 -CAfile "$CA")
ck "s_client: TLS 1.1 refused"                      grep -q 'alert protocol version' <(scl -tls1_1)
ck "s_client: no OCSP response stapled"             grep -q 'no response sent' <(scl -tls1_2 -status)
resumes() {
  local s="/tmp/km-sess.$$"
  scl -tls1_2 -sess_out "$s" >/dev/null
  local out; out="$(scl -tls1_2 -sess_in "$s")"        # a variable, not a pipe: grep -q would end the pipe early under pipefail
  rm -f "$s"; grep -q '^Reused,' <<<"$out"
}
ck "TLS 1.2 session resumption works"               resumes
ck "the cert names the hotspot gateway 10.42.0.1"   "$OSSL" verify -CAfile "$CA" -purpose sslserver -verify_ip 10.42.0.1 "$SRV"
ck "control: an address not in the SAN (10.42.0.2) is rejected" bash -c "! '$OSSL' verify -CAfile '$CA' -purpose sslserver -verify_ip 10.42.0.2 '$SRV'"
ck "the cert names kidsmedia.local and kidsmedia"   bash -c "'$OSSL' verify -CAfile '$CA' -verify_hostname kidsmedia.local '$SRV' && '$OSSL' verify -CAfile '$CA' -verify_hostname kidsmedia '$SRV'"

echo "--- handshake cost on the Zero W (curl, 8 fresh connections each) ---"
"$SCL" s_client -connect "$PI_IP:443" -servername "$NAME" -tls1_2 -CAfile "$CA" </dev/null 2>/dev/null | grep -E '^(New,|Server Temp Key)' | sed 's/^/   /'
python3 -I - "$CA" "$HTTPS" "$HTTP" "$PI_IP" <<'PY'
import subprocess, statistics, sys
ca, https, http, ip = sys.argv[1:5]
def run(url, extra):
    t = []
    for _ in range(8):
        o = subprocess.run(["curl", "-s", "-o", "/dev/null", "-m", "20", "--resolve", "kidsmedia.local:443:" + ip, "--resolve", "kidsmedia.local:80:" + ip, "-w", "%{time_connect} %{time_appconnect}"] + extra + [url + "/healthz"], capture_output=True, text=True).stdout.split()
        t.append((float(o[0]), float(o[1])))
    return t
h = run(https, ["--cacert", ca]); p = run(http, [])
ms = lambda x: 1000 * x
hs = [ms(a - c) for c, a in h]
print("   tcp connect       median %.0f ms" % statistics.median(ms(c) for c, _ in h))
print("   TLS handshake     median %.0f ms  min %.0f  max %.0f  (time_appconnect - time_connect)" % (statistics.median(hs), min(hs), max(hs)))
print("   http connect      median %.0f ms" % statistics.median(ms(c) for c, _ in p))
PY

if [ -n "$BASE" ]; then
  echo "--- plain http is unchanged against the baseline in $BASE ---"
  NOW="$(mktemp -d)"; capture_http "$NOW"
  # The app files (/ and the manifest) are replaced by every web deploy (deploy.sh), which is not an nginx
  # change: for those two, the validators (ETag, Last-Modified, Content-Length) are ignored and the body hash
  # is skipped; the rest of the headers must still match. Parity with https is checked above for the bodies.
  for f in "$BASE"/*; do
    n="$(basename "$f")"
    case "$n" in
      headers_|headers_manifest_webmanifest)
        ck "http headers identical (validators ignored, app file): $n" bash -c "diff <(grep -viE '^(etag|last-modified|content-length):' '$f') <(grep -viE '^(etag|last-modified|content-length):' '$NOW/$n')" ;;
      sha_|sha_manifest_webmanifest)
        echo "SKIP  http body hash of an app file ($n): web deploys replace it" ;;
      *) ck "http identical: $n" cmp -s "$f" "$NOW/$n" ;;
    esac
  done
  rm -rf "$NOW"
fi

echo "---"
echo "passed=$PASSED failed=$FAILED"
[ "$FAILED" -eq 0 ] && echo "ALL HTTPS CHECKS PASSED" || echo "SOME HTTPS CHECKS FAILED"
exit "$FAILED"
