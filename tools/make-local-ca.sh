#!/usr/bin/env bash
# Local certificate authority and server certificate for https://kidsmedia.local (issue #39).
# Run on the Mac. Idempotent: it reuses the CA if it exists and reissues the server certificate.
#
#   tools/make-local-ca.sh            create the CA once (if missing) and issue a fresh server certificate
#   tools/make-local-ca.sh --deploy   the same, then install the server certificate and key on the Pi,
#                                     test nginx and reload it (rolls back at once if the test fails)
#   tools/make-local-ca.sh --renew    alias for --deploy: the one command that renews the certificate
#
# Where things go:
#   ~/.kidsmedia-ca/ca.key       CA private key        Mac only, mode 600, never leaves this folder, never in git
#   ~/.kidsmedia-ca/ca.crt       CA certificate        public; copied to docs/KidsMedia-Local-CA.crt and the profile
#   ~/.kidsmedia-ca/server.key   server private key    Mac copy (mode 600) and the Pi only
#   ~/.kidsmedia-ca/server.crt   server certificate    public
#   Pi: /etc/ssl/kidsmedia/server.{crt,key}   root:www-data 640. The CA key is never copied to the Pi.
#
# The CA certificate is the only file a child's device needs (docs/https.md). A renewed server
# certificate is signed by the same CA, so devices that trust the CA need nothing new.
set -euo pipefail

HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
CA_DIR="${KIDSMEDIA_CA_DIR:-$HOME/.kidsmedia-ca}"
OSSL="${OPENSSL:-/opt/homebrew/bin/openssl}"; [ -x "$OSSL" ] || OSSL=openssl
CA_DAYS=3650          # 10 years
SERVER_DAYS=790       # iOS rejects a server certificate valid for more than 825 days
SAN="DNS:kidsmedia.local,DNS:kidsmedia,IP:10.42.0.1,IP:192.168.68.54"
DEPLOY=0
for a in "$@"; do
  case "$a" in
    --deploy|--renew) DEPLOY=1 ;;
    -h|--help) sed -n '2,19p' "$0"; exit 0 ;;
    *) echo "unknown argument: $a" >&2; exit 2 ;;
  esac
done

umask 077
mkdir -p "$CA_DIR"; chmod 700 "$CA_DIR"

# --- the CA, once ---
if [ -s "$CA_DIR/ca.key" ] && [ -s "$CA_DIR/ca.crt" ]; then
  echo "CA: reusing $CA_DIR/ca.crt"
else
  "$OSSL" ecparam -name prime256v1 -genkey -noout -out "$CA_DIR/ca.key"
  chmod 600 "$CA_DIR/ca.key"
  "$OSSL" req -new -x509 -key "$CA_DIR/ca.key" -sha256 -days "$CA_DAYS" -out "$CA_DIR/ca.crt" \
    -subj "/CN=KidsMedia Local CA/O=KidsMedia" \
    -addext "basicConstraints=critical,CA:true,pathlen:0" \
    -addext "keyUsage=critical,keyCertSign,cRLSign" \
    -addext "subjectKeyIdentifier=hash"
  echo "CA: created $CA_DIR/ca.crt (valid $CA_DAYS days)"
fi

# --- the server certificate, reissued on every run ---
TMP="$(mktemp -d)"; trap 'rm -rf "$TMP"' EXIT
"$OSSL" ecparam -name prime256v1 -genkey -noout -out "$TMP/server.key"
"$OSSL" req -new -key "$TMP/server.key" -subj "/CN=kidsmedia.local/O=KidsMedia" -out "$TMP/server.csr"
cat > "$TMP/ext.cnf" <<EOF
basicConstraints=critical,CA:false
keyUsage=critical,digitalSignature
extendedKeyUsage=serverAuth
subjectAltName=$SAN
subjectKeyIdentifier=hash
authorityKeyIdentifier=keyid,issuer
EOF
"$OSSL" x509 -req -in "$TMP/server.csr" -CA "$CA_DIR/ca.crt" -CAkey "$CA_DIR/ca.key" -CAcreateserial \
  -CAserial "$CA_DIR/ca.srl" -sha256 -days "$SERVER_DAYS" -extfile "$TMP/ext.cnf" -out "$TMP/server.crt" 2>/dev/null
"$OSSL" verify -CAfile "$CA_DIR/ca.crt" -purpose sslserver "$TMP/server.crt" >/dev/null
install -m 600 "$TMP/server.key" "$CA_DIR/server.key"
install -m 644 "$TMP/server.crt" "$CA_DIR/server.crt"
echo "server certificate: $("$OSSL" x509 -in "$CA_DIR/server.crt" -noout -enddate | sed 's/^notAfter=/expires /')"

# --- the public files the owner hands to the devices (CA certificate only) ---
chmod 644 "$CA_DIR/ca.crt"
install -m 644 "$CA_DIR/ca.crt" "$HERE/docs/KidsMedia-Local-CA.crt"
# An unsigned Apple configuration profile with one Certificate payload (root CA). PayloadUUIDs derive from the
# CA fingerprint so the profile is the same bytes every time for the same CA (a re-run changes nothing).
FP="$("$OSSL" x509 -in "$CA_DIR/ca.crt" -noout -fingerprint -sha256 | sed 's/.*=//; s/://g' | tr 'A-F' 'a-f')"
uuid() { printf '%s' "$FP$1" | shasum -a 256 | cut -c1-32 | sed -E 's/^(.{8})(.{4})(.{4})(.{4})(.{12}).*/\1-\2-\3-\4-\5/' | tr 'a-f' 'A-F'; }
python3 -I - "$CA_DIR/ca.crt" "$HERE/docs/KidsMedia-Local-CA.mobileconfig" "$(uuid profile)" "$(uuid payload)" <<'PY'
import plistlib, ssl, sys
crt, out, u_profile, u_payload = sys.argv[1:5]
der = ssl.PEM_cert_to_DER_cert(open(crt).read())
profile = {
    "PayloadType": "Configuration",
    "PayloadVersion": 1,
    "PayloadIdentifier": "local.kidsmedia.ca-profile",
    "PayloadUUID": u_profile,
    "PayloadDisplayName": "KidsMedia Local CA",
    "PayloadDescription": "Lets this device trust https://kidsmedia.local, the family media box. Installs one certificate and nothing else.",
    "PayloadOrganization": "KidsMedia",
    "PayloadContent": [{
        "PayloadType": "com.apple.security.root",
        "PayloadVersion": 1,
        "PayloadIdentifier": "local.kidsmedia.ca-profile.root",
        "PayloadUUID": u_payload,
        "PayloadDisplayName": "KidsMedia Local CA",
        "PayloadCertificateFileName": "KidsMedia-Local-CA.cer",
        "PayloadContent": der,
    }],
}
with open(out, "wb") as f:
    plistlib.dump(profile, f, fmt=plistlib.FMT_XML, sort_keys=True)
PY
echo "public files: docs/KidsMedia-Local-CA.crt, docs/KidsMedia-Local-CA.mobileconfig"

[ "$DEPLOY" -eq 1 ] || { echo "not deploying (pass --deploy to install on the Pi)"; exit 0; }

# --- deploy to the Pi ---
# shellcheck source=/dev/null
[ -r "$HERE/deploy.conf" ] && . "$HERE/deploy.conf"
HOST="${KIDSMEDIA_HOST:?KIDSMEDIA_HOST is not set (deploy.conf)}"
SSH=(ssh -o IdentityAgent=none -o IdentitiesOnly=yes -o ConnectTimeout=10 -i "$HOME/.ssh/id_ed25519" "$HOST")
"${SSH[@]}" true || { echo "FATAL: cannot reach $HOST" >&2; exit 1; }
if "${SSH[@]}" 'findmnt -no VFS-OPTIONS / | grep -qE "(^|,)ro(,|\$)"'; then
  echo "FATAL: the Pi root is read-only (overlay on). Disable the overlay first: docs/operations.md" >&2
  exit 1
fi
# The files go to a staging folder first; the Pi side installs them, tests nginx and rolls back on failure.
STAGE="/tmp/kidsmedia-tls.$$"
"${SSH[@]}" "mkdir -m 700 $STAGE"
cat "$CA_DIR/server.crt" | "${SSH[@]}" "cat > $STAGE/server.crt"
cat "$CA_DIR/server.key" | "${SSH[@]}" "cat > $STAGE/server.key"
cat "$CA_DIR/ca.crt" | "${SSH[@]}" "cat > $STAGE/ca.crt"      # public; lets verify/check-all.sh verify the chain on the Pi
"${SSH[@]}" "sudo STAGE=$STAGE bash -s" <<'PI'
set -euo pipefail
D=/etc/ssl/kidsmedia
install -d -m 750 -o root -g www-data "$D"
BK="$D/backup-$(date +%Y%m%d-%H%M%S)"
mkdir -m 700 "$BK"
for f in server.crt server.key; do [ -f "$D/$f" ] && cp -p "$D/$f" "$BK/$f"; done
install -m 644 -o root -g www-data "$STAGE/server.crt" "$D/server.crt"
install -m 640 -o root -g www-data "$STAGE/server.key" "$D/server.key"
install -m 644 -o root -g www-data "$STAGE/ca.crt" "$D/ca.crt"
shred -u "$STAGE/server.key" 2>/dev/null || rm -f "$STAGE/server.key"
rm -rf "$STAGE"
if [ -x /opt/kidsmedia/provision.sh ]; then
  /opt/kidsmedia/provision.sh --tls-only || {
    echo "provision --tls-only failed; restoring the previous certificate" >&2
    for f in server.crt server.key; do [ -f "$BK/$f" ] && install -m 640 -o root -g www-data "$BK/$f" "$D/$f"; done
    nginx -t && systemctl reload nginx
    exit 1
  }
else
  echo "FATAL: /opt/kidsmedia/provision.sh is missing on the Pi; run ./deploy.sh first" >&2; exit 1
fi
PI
echo "deployed. Check it: verify/verify-https.sh check"
