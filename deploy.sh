#!/usr/bin/env bash
# Push this directory to the Pi and (optionally) run the provisioner.
#
#   ./deploy.sh                    # sync only
#   ./deploy.sh --provision        # sync, then run provision.sh
#   ./deploy.sh --provision --wipe-drive --with-overlay
#   ./deploy.sh --verify           # sync, then run checks only
#
# Refuses to sync against a read-only root, because the overlay must be
# disabled before config changes can persist.
set -euo pipefail

# Host-specific settings live in deploy.conf (gitignored). See deploy.conf.example.
# shellcheck source=/dev/null
[ -r "$(dirname "${BASH_SOURCE[0]}")/deploy.conf" ] && . "$(dirname "${BASH_SOURCE[0]}")/deploy.conf"
HOST="${KIDSMEDIA_HOST:-}"
if [ -z "$HOST" ]; then
  echo "FATAL: KIDSMEDIA_HOST is not set." >&2
  echo "Copy deploy.conf.example to deploy.conf and set it, or export KIDSMEDIA_HOST." >&2
  exit 2
fi
SSH_OPTS=(-o IdentityAgent=none -o IdentitiesOnly=yes -o ConnectTimeout=10 -i "$HOME/.ssh/id_ed25519")
HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
DEST=/opt/kidsmedia

PROVISION=0
VERIFY=0
PASSTHRU=()
for a in "$@"; do
  case "$a" in
    --provision) PROVISION=1 ;;
    --verify)    VERIFY=1 ;;
    *)           PASSTHRU+=("$a") ;;
  esac
done

if ! ssh "${SSH_OPTS[@]}" "$HOST" true 2>/dev/null; then
  echo "FATAL: cannot reach $HOST" >&2
  if [ -n "${KIDSMEDIA_MAC:-}" ]; then
    echo "If the IP moved, find it with: arp -an | grep -i '$KIDSMEDIA_MAC'" >&2
  else
    echo "If the IP moved, set KIDSMEDIA_MAC in deploy.conf to get a lookup hint here." >&2
  fi
  exit 1
fi

if ssh "${SSH_OPTS[@]}" "$HOST" 'findmnt -no VFS-OPTIONS / | grep -qE "(^|,)ro(,|\$)"'; then
  echo "FATAL: root is read-only (the overlay is enabled)." >&2
  echo "Run this on the Pi first, then reboot:" >&2
  echo "  sudo raspi-config nonint disable_overlayfs && sudo raspi-config nonint disable_bootro && sudo reboot" >&2
  exit 1
fi

echo "==> syncing $HERE -> $HOST:$DEST"
# Run rsync as root on the far side. Chowning the destination to the login user
# instead would work exactly once: the run leaves it owned by root, so the next
# one cannot write into it.
#
# --chown=root:root is also required. Plain `-a` implies -o/-g, which preserves
# the LOCAL uid/gid (501:staff on macOS) onto the Pi's files.
ssh "${SSH_OPTS[@]}" "$HOST" "sudo mkdir -p $DEST"
rsync -a --delete --chown=root:root --rsync-path="sudo rsync" \
  --exclude 'baseline/' --exclude '.git/' --exclude 'deploy.conf' \
  --exclude 'reports/' --exclude '.DS_Store' \
  -e "ssh ${SSH_OPTS[*]}" \
  "$HERE/" "$HOST:$DEST/"
# --exclude protects a file from --delete rather than removing it, so a copy
# synced before the exclusion existed would linger forever. Clear it explicitly.
ssh "${SSH_OPTS[@]}" "$HOST" "sudo rm -f $DEST/deploy.conf; sudo chmod +x $DEST/provision.sh $DEST/verify/check-all.sh"
echo "==> synced"

if [ "$VERIFY" -eq 1 ]; then
  ssh -t "${SSH_OPTS[@]}" "$HOST" "sudo $DEST/provision.sh --verify-only"
elif [ "$PROVISION" -eq 1 ]; then
  ssh -t "${SSH_OPTS[@]}" "$HOST" "sudo $DEST/provision.sh ${PASSTHRU[*]:-}"
else
  echo "==> not provisioning (pass --provision to run it)"
fi
