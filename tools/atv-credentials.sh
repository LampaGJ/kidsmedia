#!/usr/bin/env bash
# The owner's command for the Apple TV hand-off (#105; docs/apple-tv.md). Run it on the Mac, never on the box.
#
#   tools/atv-credentials.sh copy-from <ssh-host>   copy that host's ~/.pyatv.conf to the box (your existing pairings)
#   tools/atv-credentials.sh pair <apple-tv-id>     pair one Apple TV from the box: type the PIN the Apple TV shows
#
# The pairing file is a secret. copy-from streams it through this Mac straight into the box (no copy on the Mac, nothing
# printed); pair shows only pyatv's own prompt. On the box the file ends up at /srv/state/pyatv.conf, owner kidsmediastate,
# mode 600. A file that is not a pyatv pairing file (not JSON with a "devices" list) is refused and the old file stays.
# To undo: ssh to the box and delete /srv/state/pyatv.conf; every Apple TV then reads "Not set up".
#
# The box comes from KIDSMEDIA_HOST in deploy.conf (as deploy.sh). The test (tools/atv-credentials.test.sh) swaps ssh, sudo
# and the paths below for stubs through the KIDSMEDIA_* variables; nothing else reads them.
set -euo pipefail

HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ENV_HOST="${KIDSMEDIA_HOST:-}"   # a value in the environment wins over deploy.conf
# shellcheck source=/dev/null
[ -r "$HERE/../deploy.conf" ] && . "$HERE/../deploy.conf"
HOST="${ENV_HOST:-${KIDSMEDIA_HOST:-}}"
SSH="${KIDSMEDIA_SSH:-ssh}"
CONF="${KIDSMEDIA_ATV_CONF:-/srv/state/pyatv.conf}"
VENV="${KIDSMEDIA_ATV_VENV:-/opt/kidsmedia-atv/venv}"
OWNER="${KIDSMEDIA_ATV_OWNER:-kidsmediastate}"
SSH_OPTS=(-o IdentityAgent=none -o IdentitiesOnly=yes -o ConnectTimeout=10)
[ -z "${KIDSMEDIA_SSH:-}" ] && SSH_OPTS+=(-i "$HOME/.ssh/id_ed25519")

usage() { sed -n '2,13p' "${BASH_SOURCE[0]}" | sed 's/^# \{0,1\}//' >&2; exit 2; }
die() { echo "atv-credentials: $*" >&2; exit 1; }
[ $# -ge 1 ] || usage
[ -n "$HOST" ] || die "KIDSMEDIA_HOST is not set (copy deploy.conf.example to deploy.conf)"

# Runs on the box as the ssh user. Reads the new file on stdin, checks it, then swaps it in as the service's own file.
# $1 target, $2 owner. Prints one status line and never the file.
INSTALL_REMOTE='
conf=$1; owner=$2
tmp=$(mktemp) || exit 1
trap "rm -f \"$tmp\"" EXIT
cat > "$tmp"
python3 -c "import json, sys
d = json.load(open(sys.argv[1]))
assert isinstance(d, dict) and isinstance(d.get(\"devices\"), list)" "$tmp" 2>/dev/null \
  || { echo "refused: that is not a pyatv pairing file (the old file is untouched)" >&2; exit 3; }
sudo sh -c "umask 077; cat \"\$1\" > \"\$2.new\" && chown \"\$3:\$3\" \"\$2.new\" && chmod 600 \"\$2.new\" && mv -f \"\$2.new\" \"\$2\"" sh "$tmp" "$conf" "$owner" \
  || { echo "could not install $conf" >&2; exit 1; }
echo "installed $conf (owner $owner, mode 600)"
'

# Runs on the box with a terminal. Pairs into a private scratch copy, then installs it the same way.
# $1 id, $2 target, $3 owner, $4 venv.
PAIR_REMOTE='
id=$1; conf=$2; owner=$3; venv=$4
umask 077
dir=$(mktemp -d) || exit 1
trap "rm -rf \"$dir\"" EXIT
work=$dir/pyatv.conf
[ -e "$conf" ] && sudo cat "$conf" > "$work"
"$venv/bin/atvremote" --storage file --storage-filename "$work" --id "$id" --protocol companion pair || { echo "pairing failed (nothing was changed)" >&2; exit 1; }
python3 -c "import json, sys
d = json.load(open(sys.argv[1]))
assert isinstance(d, dict) and isinstance(d.get(\"devices\"), list)" "$work" 2>/dev/null || { echo "pairing wrote no usable file" >&2; exit 1; }
sudo sh -c "umask 077; cat \"\$1\" > \"\$2.new\" && chown \"\$3:\$3\" \"\$2.new\" && chmod 600 \"\$2.new\" && mv -f \"\$2.new\" \"\$2\"" sh "$work" "$conf" "$owner" \
  || { echo "could not install $conf" >&2; exit 1; }
echo "paired $id; installed $conf (owner $owner, mode 600)"
'

case "$1" in
  copy-from)
    [ $# -eq 2 ] || usage
    src="$2"
    [[ "$src" =~ ^[A-Za-z0-9][A-Za-z0-9._@:-]*$ ]] || die "not a usable ssh host name: $src"
    # The file goes source -> this Mac's pipe -> box. pipefail: if the source cannot be read, the box gets an empty
    # stream, refuses it, and keeps its old file.
    "$SSH" "${SSH_OPTS[@]}" -- "$src" 'cat ~/.pyatv.conf' \
      | "$SSH" "${SSH_OPTS[@]}" -- "$HOST" "bash -c $(printf %q "$INSTALL_REMOTE") atv-install $(printf %q "$CONF") $(printf %q "$OWNER")"
    ;;
  pair)
    [ $# -eq 2 ] || usage
    id="$2"
    [[ "$id" =~ ^[A-Za-z0-9][A-Za-z0-9:._-]{3,63}$ ]] || die "not an Apple TV id (see the list in the player, or: atvremote scan on the box): $id"
    "$SSH" "${SSH_OPTS[@]}" -t -- "$HOST" "bash -c $(printf %q "$PAIR_REMOTE") atv-pair $(printf %q "$id") $(printf %q "$CONF") $(printf %q "$OWNER") $(printf %q "$VENV")"
    ;;
  *) usage ;;
esac
