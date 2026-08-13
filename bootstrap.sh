#!/usr/bin/env bash
#
# Bootstrap a freshly flashed Raspberry Pi into a kidsmedia appliance.
#
#   curl -fsSL https://raw.githubusercontent.com/LampaGJ/kidsmedia/main/bootstrap.sh | sudo bash
#
# or, having cloned already:
#
#   sudo ./bootstrap.sh [--wipe-drive] [--with-overlay]
#
# Clones (or updates) the project, then runs provision.sh. Every argument is
# passed straight through to provision.sh.
#
# It deliberately does NOT enable the read-only overlay unless you ask for it.
# A first boot that freezes a misconfigured box is far worse than one that
# leaves it writable and waiting: recovering a frozen box means pulling the SD
# card and editing cmdline.txt on another machine. Enable the overlay once you
# have verified the box works.
#
set -euo pipefail

REPO="${KIDSMEDIA_REPO:-https://github.com/LampaGJ/kidsmedia.git}"
BRANCH="${KIDSMEDIA_BRANCH:-main}"
DEST="${KIDSMEDIA_DEST:-/opt/kidsmedia}"

[ "$(id -u)" -eq 0 ] || { echo "must run as root (use sudo)" >&2; exit 1; }

say() { printf '\n\033[1m== %s\033[0m\n' "$*"; }

say "Waiting for the network"
# A first boot may reach this before wifi has associated. Fail loudly after a
# bounded wait rather than hanging forever or dying on the first DNS miss.
for i in $(seq 1 60); do
    if getent hosts github.com >/dev/null 2>&1; then
        echo "   network is up after ${i}s"
        break
    fi
    [ "$i" -eq 60 ] && {
        echo "FATAL: no network after 60s. Configure wifi first." >&2
        echo "Raspberry Pi Imager can set it at flash time, or run:" >&2
        echo "  sudo nmcli device wifi connect '<SSID>' password '<password>'" >&2
        exit 1
    }
    sleep 1
done

say "Installing prerequisites"
# Raspberry Pi OS Lite does not always ship git.
MISSING=()
for p in git rsync exfatprogs; do
    dpkg -s "$p" >/dev/null 2>&1 || MISSING+=("$p")
done
if [ ${#MISSING[@]} -gt 0 ]; then
    echo "   installing: ${MISSING[*]}"
    apt-get update -qq
    DEBIAN_FRONTEND=noninteractive apt-get install -y -qq "${MISSING[@]}"
else
    echo "   nothing to install"
fi

say "Fetching the project"
if [ -d "$DEST/.git" ]; then
    git -C "$DEST" fetch --quiet origin "$BRANCH"
    git -C "$DEST" reset --hard --quiet "origin/$BRANCH"
    echo "   updated $DEST to origin/$BRANCH"
else
    rm -rf "$DEST"
    git clone --quiet --branch "$BRANCH" --depth 1 "$REPO" "$DEST"
    echo "   cloned $REPO to $DEST"
fi
chmod +x "$DEST/provision.sh" "$DEST/verify/check-all.sh"

say "Provisioning"
"$DEST/provision.sh" "$@"

cat <<EOF

== Next steps ==

1. Set your wifi in /etc/kidsmedia/wifi.conf, then create the connections:
     sudo nmcli device wifi connect '<SSID>' password '<password>'
     sudo nmcli device wifi hotspot ifname wlan0 con-name KidsMedia-Hotspot \\
          ssid KidsMedia password '<choose-one>'
     sudo nmcli connection modify KidsMedia-Hotspot connection.autoconnect no

2. Load media. Fastest with the drive plugged into a computer directly.

3. Verify:
     sudo $DEST/provision.sh --verify-only

4. Only once that is green, freeze the root filesystem:
     sudo $DEST/provision.sh --with-overlay && sudo reboot

EOF
