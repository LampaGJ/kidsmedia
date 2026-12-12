#!/usr/bin/env bash
#
# kidsmedia provisioner — turns a stock Raspberry Pi OS install on a Pi Zero W
# into the hardened media appliance described in
# docs/superpowers/specs/2026-08-13-kidsmedia-power-loss-hardening-design.md
#
# Runs ON the Pi. Idempotent: re-running is a no-op for anything already done,
# so it is safe to run repeatedly and safe to resume after a failure.
#
#   sudo /opt/kidsmedia/provision.sh                  # everything non-destructive
#   sudo /opt/kidsmedia/provision.sh --wipe-drive     # also repartition the T7
#   sudo /opt/kidsmedia/provision.sh --with-overlay   # also freeze the root fs
#   sudo /opt/kidsmedia/provision.sh --verify-only    # change nothing, just check
#   sudo /opt/kidsmedia/provision.sh --tls-only       # only the https site: install, test, reload (docs/https.md)
#
# The two dangerous phases are opt-in by design:
#   --wipe-drive   destroys all data on the USB drive, but ONLY if the drive is
#                  not already provisioned. If both partition labels exist the
#                  phase skips regardless of the flag, so re-running a command
#                  that still carries --wipe-drive cannot eat a loaded library.
#                  To genuinely start over: wipefs -a the partitions first.
#   --with-overlay makes the root filesystem read-only, after which config
#                  changes require disable_overlayfs and two reboots
#
# Running against an already-loaded library is safe. No phase touches library
# contents. The only cost is that minidlna restarts and rescans.
#
set -euo pipefail

HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"

LIBRARY_LABEL=KidsMedia
STATE_LABEL=kidsstate
MEDIA_ROOT=/srv/media
STATE_MOUNT=/srv/state
DISK=/dev/sda

# Exact geometry. Derived once from a 931.5GiB Samsung T7 and asserted below,
# because a different disk size would silently produce a different layout.
EXPECT_DISK_SECTORS=1953525168
P2_START=411648
P2_SIZE=1919557632      # 915.3 GiB library
P3_START=1919969280
P3_SIZE=33554432        # 16 GiB state

WIPE_DRIVE=0
WITH_OVERLAY=0
VERIFY_ONLY=0
TLS_ONLY=0
FORCE_NGINX_RELOAD=0
TLS_LINK_CHANGED=0
TLS_ROLLED_BACK=0
for a in "$@"; do
    case "$a" in
        --wipe-drive)   WIPE_DRIVE=1 ;;
        --with-overlay) WITH_OVERLAY=1 ;;
        --verify-only)  VERIFY_ONLY=1 ;;
        --tls-only)     TLS_ONLY=1 ;;
        -h|--help)      sed -n '2,27p' "$0"; exit 0 ;;
        *) echo "unknown argument: $a" >&2; exit 2 ;;
    esac
done

[ "$(id -u)" -eq 0 ] || { echo "must run as root (use sudo)" >&2; exit 1; }

# Which installed files differ from the payload. phase_files sets these BEFORE it
# copies anything over, so that avahi, the state service, the watchdog timer and
# nginx are restarted only when their own file really changed.
CHANGED_AVAHI=0
CHANGED_STATE_UNIT=0
CHANGED_WATCHDOG_UNITS=0
CHANGED_NGINX_SITE=0
changed() { # changed <path below rootfs/>: the payload copy differs from (or is missing at) /<path>
    ! cmp -s "$HERE/rootfs/$1" "/$1" 2>/dev/null
}

say()  { printf '\n\033[1m== %s\033[0m\n' "$*"; }
info() { printf '   %s\n' "$*"; }
skip() { printf '   (already done) %s\n' "$*"; }
die()  { printf '\nFATAL: %s\n' "$*" >&2; exit 1; }

# ---------------------------------------------------------------- preflight --
preflight() {
    say "Preflight"
    local model; model=$(tr -d '\0' < /proc/device-tree/model 2>/dev/null || echo unknown)
    info "board: $model"
    case "$model" in
        *"Zero W"*) : ;;
        *) info "WARNING: expected a Pi Zero W; continuing anyway" ;;
    esac

    for t in sfdisk mkfs.exfat mkfs.ext4 fsck.exfat e2fsck rsync raspi-config; do
        command -v "$t" >/dev/null || die "missing required tool: $t"
    done
    info "all required tools present"

    [ -d "$HERE/rootfs" ] || die "no rootfs/ next to this script (expected $HERE/rootfs)"
    info "payload found at $HERE/rootfs"

    if [ ! -b "$DISK" ]; then
        info "WARNING: $DISK is absent — drive phases will be skipped"
    fi

    if findmnt -no VFS-OPTIONS / | grep -qE '(^|,)ro(,|$)'; then
        die "root is read-only. Disable the overlay first:
    sudo raspi-config nonint disable_overlayfs && sudo raspi-config nonint disable_bootro && sudo reboot"
    fi
    info "root is writable — provisioning can proceed"
}

# ------------------------------------------------------------ 1. partitions --
phase_partitions() {
    say "1. Partition the drive"
    [ -b "$DISK" ] || { info "no $DISK; skipping"; return 0; }

    if lsblk -no LABEL "$DISK" | grep -qx "$STATE_LABEL" \
       && lsblk -no LABEL "$DISK" | grep -qx "$LIBRARY_LABEL"; then
        skip "both $LIBRARY_LABEL and $STATE_LABEL already exist"
        return 0
    fi

    if [ "$WIPE_DRIVE" -ne 1 ]; then
        info "drive is not partitioned as expected, but --wipe-drive was not given."
        info "Re-run with --wipe-drive to DESTROY ALL DATA on $DISK and lay it out."
        return 0
    fi

    local sectors; sectors=$(blockdev --getsz "$DISK")
    [ "$sectors" -eq "$EXPECT_DISK_SECTORS" ] \
        || die "disk is $sectors sectors, layout assumes $EXPECT_DISK_SECTORS. Refusing to guess."

    info "unmounting anything on $DISK"
    awk -v d="$DISK" '$1 ~ "^"d {print $2}' /proc/mounts | while read -r mp; do
        umount -l "$mp" || true
    done
    systemctl stop minidlna 2>/dev/null || true

    info "writing partition table"
    sfdisk --force "$DISK" <<EOF
label: gpt
unit: sectors
first-lba: 34

${DISK}1 : start=40, size=409600, type=C12A7328-F81F-11D2-BA4B-00A0C93EC93B, name="EFI System Partition"
${DISK}2 : start=$P2_START, size=$P2_SIZE, type=EBD0A0A2-B9E5-4433-87C0-68B6B72699C7, name="$LIBRARY_LABEL"
${DISK}3 : start=$P3_START, size=$P3_SIZE, type=0FC63DAF-8483-4772-8E79-3D69D8477DE4, name="$STATE_LABEL"
EOF
    partprobe "$DISK" || blockdev --rereadpt "$DISK"
    sleep 3

    info "creating filesystems"
    mkfs.exfat -L "$LIBRARY_LABEL" "${DISK}2"
    mkfs.ext4 -F -L "$STATE_LABEL" -m 1 "${DISK}3" >/dev/null
    info "done: $(lsblk -no NAME,SIZE,FSTYPE,LABEL "$DISK" | tr '\n' ' ')"
}

# ----------------------------------------------------------------- 2. files --
phase_files() {
    say "2. Install config payload"
    changed etc/avahi/avahi-daemon.conf && CHANGED_AVAHI=1
    changed etc/systemd/system/kidsmedia-state.service && CHANGED_STATE_UNIT=1
    changed etc/systemd/system/kidsmedia-mdns-watchdog.service && CHANGED_WATCHDOG_UNITS=1
    changed etc/systemd/system/kidsmedia-mdns-watchdog.timer && CHANGED_WATCHDOG_UNITS=1
    changed etc/nginx/sites-available/kidsmedia && CHANGED_NGINX_SITE=1
    changed etc/nginx/sites-available/kidsmedia-tls && CHANGED_NGINX_SITE=1
    rsync -a --chown=root:root "$HERE/rootfs/" /
    chmod 755 /usr/local/bin/usb-media /usr/local/bin/media-rw \
              /usr/local/bin/media-ro /usr/local/bin/wifi-fallback.sh \
              /usr/local/bin/mdns-watchdog /usr/local/bin/mdns-probe 2>/dev/null || true
    # NetworkManager runs a dispatcher script only if it is root-owned, executable
    # and not writable by anyone else.
    chmod 755 /etc/NetworkManager/dispatcher.d/90-kidsmedia-mdns 2>/dev/null || true
    info "payload installed"

    # The local override that defeats volatile journald. Removing it is the
    # point; see the comment in 99-kidsmedia-volatile.conf.
    for stale in /etc/systemd/journald.conf.d/50-persistent.conf \
                 /etc/systemd/journald.conf.d/10-volatile.conf; do
        if [ -f "$stale" ]; then rm -f "$stale"; info "removed $stale"; fi
    done

    # First-run only. Never overwrite a configured file.
    if [ -f /etc/kidsmedia/wifi.conf ]; then
        skip "/etc/kidsmedia/wifi.conf already present"
    elif [ -f "$HERE/config/wifi.conf.example" ]; then
        install -d /etc/kidsmedia
        install -m 600 "$HERE/config/wifi.conf.example" /etc/kidsmedia/wifi.conf
        info "installed /etc/kidsmedia/wifi.conf from the example - EDIT IT"
    fi

    systemctl daemon-reload
    udevadm control --reload-rules
    info "systemd and udev reloaded"
}

# Enable the https site only when its certificate and key exist (they are not in the repo:
# tools/make-local-ca.sh --deploy installs them). An enabled site with no certificate would stop nginx
# from starting, so without them the link is removed and port 80 carries on alone.
tls_link() {
    local tls=/etc/nginx/sites-available/kidsmedia-tls link=/etc/nginx/sites-enabled/kidsmedia-tls
    [ -f "$tls" ] || return 0
    if [ -s /etc/ssl/kidsmedia/server.crt ] && [ -s /etc/ssl/kidsmedia/server.key ]; then
        if [ "$(readlink "$link" 2>/dev/null)" = "$tls" ]; then
            skip "https site already enabled"
        else
            ln -sfn "$tls" "$link"; TLS_LINK_CHANGED=1; info "enabled the https site"
        fi
    elif [ -L "$link" ]; then
        rm -f "$link"; TLS_LINK_CHANGED=1; info "disabled the https site (no certificate in /etc/ssl/kidsmedia)"
    else
        skip "no certificate in /etc/ssl/kidsmedia; https stays off (docs/https.md)"
    fi
}

# ----------------------------------------------------------------- 2b. web --
phase_web() {
    say "2b. Web UI (nginx site)"
    install -d /opt/kidsmedia/web
    local site=/etc/nginx/sites-available/kidsmedia
    if [ ! -f "$site" ]; then
        info "no $site (payload missing); skipping"
        return 0
    fi

    # The stock page is replaced by the kidsmedia site.
    local nginx_dirty=$CHANGED_NGINX_SITE
    if [ -e /etc/nginx/sites-enabled/default ] || [ -L /etc/nginx/sites-enabled/default ]; then
        rm -f /etc/nginx/sites-enabled/default
        nginx_dirty=1
        info "removed the stock default site"
    else
        skip "stock default site already removed"
    fi

    if [ "$(readlink /etc/nginx/sites-enabled/kidsmedia 2>/dev/null)" = "$site" ]; then
        skip "kidsmedia site already enabled"
    else
        ln -sfn "$site" /etc/nginx/sites-enabled/kidsmedia
        nginx_dirty=1
        info "enabled the kidsmedia site"
    fi

    tls_link
    { [ "$TLS_LINK_CHANGED" -eq 1 ] || [ "$FORCE_NGINX_RELOAD" -eq 1 ]; } && nginx_dirty=1

    if [ "$nginx_dirty" -eq 0 ] && systemctl is-active --quiet nginx; then
        skip "nginx site unchanged; not reloading"
        return 0
    fi

    # A bad config must never take nginx down: test first, reload only if it passes.
    if nginx -t >/dev/null 2>&1; then
        systemctl reload nginx 2>/dev/null || systemctl restart nginx || true
        info "nginx: $(systemctl is-active nginx)"
    else
        info "WARNING: nginx -t failed; leaving the running config alone:"
        nginx -t 2>&1 | sed 's/^/     /' || true
        # Roll back at once: a broken https site must never stand in the way of port 80.
        if [ -L /etc/nginx/sites-enabled/kidsmedia-tls ]; then
            rm -f /etc/nginx/sites-enabled/kidsmedia-tls
            if nginx -t >/dev/null 2>&1; then
                systemctl reload nginx 2>/dev/null || true
                info "rolled back: the https site is disabled, port 80 is as before"
            fi
            TLS_ROLLED_BACK=1
        fi
    fi
}

# --tls-only: install the https site from the payload and (re)load nginx. Used by tools/make-local-ca.sh
# --deploy after it has put a new certificate on the Pi. Does not touch drives, boot files or mounts.
phase_tls_only() {
    say "https site (--tls-only)"
    local src="$HERE/rootfs/etc/nginx/sites-available/kidsmedia-tls"
    [ -f "$src" ] || die "no $src (run ./deploy.sh first)"
    install -m 644 -o root -g root "$src" /etc/nginx/sites-available/kidsmedia-tls
    FORCE_NGINX_RELOAD=1
    phase_web
    [ "$TLS_ROLLED_BACK" -eq 0 ] || return 1
    systemctl is-active --quiet nginx || return 1
    ss -ltn | grep -qE '0\.0\.0\.0:443 ' || { info "WARNING: nothing listens on 443 (no certificate?)"; return 1; }
}

# ------------------------------------------------------------- 3. boot conf --
phase_bootconf() {
    say "3. Boot configuration"
    local cfg=/boot/firmware/config.txt
    [ -f "$cfg" ] || cfg=/boot/config.txt
    [ -f "$cfg" ] || die "cannot find config.txt"

    if grep -q '^dtoverlay=gpio-shutdown' "$cfg"; then
        skip "gpio-shutdown already in $cfg"
    else
        printf '\n# Clean-halt button: momentary NO switch, GPIO3 (pin 5) to GND (pin 6).\ndtoverlay=gpio-shutdown\n' >> "$cfg"
        info "added gpio-shutdown to $cfg"
    fi
}

# ---------------------------------------------------------------- 4. tuning --
phase_tuning() {
    say "4. Write reduction and boot tuning"

    if [ -f /etc/cloud/cloud-init.disabled ]; then
        skip "cloud-init already disabled"
    else
        touch /etc/cloud/cloud-init.disabled
        info "disabled cloud-init"
    fi
    for u in cloud-init-local cloud-init-main cloud-init-network cloud-config cloud-final; do
        systemctl mask "$u.service" >/dev/null 2>&1 || true
    done

    # netplan generate runs several times during NM startup and warns on every
    # one; on this CPU each run costs ~13s.
    for y in /lib/netplan/*.yaml; do
        [ -e "$y" ] || continue
        if [ "$(stat -c '%a' "$y")" = "600" ]; then skip "$y already 600"
        else chmod 600 "$y"; info "tightened $y to 600"; fi
    done

    # nginx binds 0.0.0.0 and does not need an address to exist. Waiting on
    # network-online chained it behind NetworkManager's ~70s startup.
    if systemctl is-enabled NetworkManager-wait-online.service >/dev/null 2>&1; then
        systemctl disable NetworkManager-wait-online.service >/dev/null 2>&1 || true
        info "disabled NetworkManager-wait-online"
    else
        skip "NetworkManager-wait-online already disabled"
    fi

    systemctl restart systemd-journald
    rm -rf /var/log/journal
    info "journald restarted onto volatile storage"
}

# ---------------------------------------------------------------- 5. mounts --
phase_mounts() {
    say "5. Mount and populate"
    [ -b "${DISK}2" ] || { info "no ${DISK}2; skipping"; return 0; }

    if [ "$(findmnt -no SOURCE "$STATE_MOUNT" 2>/dev/null)" = "${DISK}3" ] \
       && [ "$(findmnt -no SOURCE "$MEDIA_ROOT" 2>/dev/null)" = "${DISK}2" ]; then
        # Remounting a drive that is already mounted right would interrupt
        # playback and the state service for nothing.
        skip "${DISK}2 and ${DISK}3 already mounted at $MEDIA_ROOT and $STATE_MOUNT"
    else
        findmnt -no TARGET "${DISK}2" >/dev/null 2>&1 && umount -l "$(findmnt -no TARGET "${DISK}2")" || true
        findmnt -no TARGET "${DISK}3" >/dev/null 2>&1 && umount -l "$(findmnt -no TARGET "${DISK}3")" || true
        rmdir "$MEDIA_ROOT/usb-$LIBRARY_LABEL" 2>/dev/null || true

        /usr/local/bin/usb-media add "$(basename "${DISK}3")"
        /usr/local/bin/usb-media add "$(basename "${DISK}2")"
    fi

    mountpoint -q "$STATE_MOUNT" || die "state partition failed to mount at $STATE_MOUNT"
    mountpoint -q "$MEDIA_ROOT"  || die "library failed to mount at $MEDIA_ROOT"
    info "library at $MEDIA_ROOT ($(findmnt -no VFS-OPTIONS $MEDIA_ROOT))"
    info "state   at $STATE_MOUNT ($(findmnt -no VFS-OPTIONS $STATE_MOUNT))"

    # Top-level folders are what DLNA and web clients see first.
    if [ -d "$MEDIA_ROOT/Movies" ] && [ -d "$MEDIA_ROOT/TV Shows" ]; then
        skip "Movies and TV Shows already exist"
    else
        mount -o remount,rw "$MEDIA_ROOT"
        mkdir -p "$MEDIA_ROOT/Movies" "$MEDIA_ROOT/TV Shows"
        chown kidsmedia:kidsmedia "$MEDIA_ROOT/Movies" "$MEDIA_ROOT/TV Shows" 2>/dev/null || true
        sync
        mount -o remount,ro "$MEDIA_ROOT"
        info "created Movies and TV Shows at the media root"
    fi

    install -d -o minidlna -g minidlna "$STATE_MOUNT/minidlna" 2>/dev/null \
        || mkdir -p "$STATE_MOUNT/minidlna"
    # A running minidlna is left alone: restarting it interrupts DLNA playback
    # and triggers a rescan. It is only started when it is not running.
    if systemctl is-active --quiet minidlna; then
        skip "minidlna already running; not restarting it"
    else
        systemctl restart minidlna || true
    fi
    info "minidlna: $(systemctl is-active minidlna)"
}

# ------------------------------------------------ 5b. state and one address --
phase_state() {
    say "5b. State service and one address (kidsmedia.local)"

    if id -u kidsmediastate >/dev/null 2>&1; then
        skip "user kidsmediastate exists"
    else
        useradd --system --user-group --no-create-home --home-dir /nonexistent \
                --shell /usr/sbin/nologin kidsmediastate
        info "created system user kidsmediastate"
    fi

    local state_dir="$STATE_MOUNT/kidsmedia" mounted=0
    if mountpoint -q "$STATE_MOUNT"; then
        mounted=1
        install -d -o kidsmediastate -g kidsmediastate -m 0750 "$state_dir"
        if [ -n "$(find "$state_dir" ! -user kidsmediastate -print -quit)" ]; then
            chown -R kidsmediastate:kidsmediastate "$state_dir"
            info "fixed ownership under $state_dir"
        fi
        info "state dir $state_dir ($(stat -c '%U:%G %a' "$state_dir"))"
    else
        info "WARNING: $STATE_MOUNT is not mounted; kidsmedia-state retries every 2 s until it is"
    fi

    # The unit file is the payload; the program itself is under /opt/kidsmedia/tools,
    # synced by deploy.sh, so its hash decides whether the service must restart.
    install -d /etc/kidsmedia
    local want have
    want=$(sha256sum "$HERE/tools/state_service.py" | cut -d' ' -f1)
    have=$(cat /etc/kidsmedia/state-service.sha256 2>/dev/null || true)
    systemctl is-enabled --quiet kidsmedia-state.service 2>/dev/null \
        || { systemctl enable kidsmedia-state.service >/dev/null 2>&1; info "enabled kidsmedia-state"; }
    if [ "$CHANGED_STATE_UNIT" -eq 1 ] || [ "$want" != "$have" ] \
       || ! systemctl is-active --quiet kidsmedia-state.service; then
        if [ "$mounted" -eq 1 ]; then
            systemctl restart kidsmedia-state.service
            printf '%s\n' "$want" > /etc/kidsmedia/state-service.sha256
            for _ in 1 2 3 4 5 6 7 8 9 10; do
                curl -fsS -m 2 http://127.0.0.1:8081/v1/health >/dev/null 2>&1 && break
                sleep 1
            done
            info "kidsmedia-state restarted: $(systemctl is-active kidsmedia-state.service)"
        else
            systemctl start --no-block kidsmedia-state.service || true
        fi
    else
        skip "kidsmedia-state unchanged and running"
    fi

    # avahi: restart only when its config file changed.
    systemctl is-enabled --quiet avahi-daemon.service 2>/dev/null \
        || systemctl enable avahi-daemon.service >/dev/null 2>&1 || true
    if [ "$CHANGED_AVAHI" -eq 1 ]; then
        systemctl restart avahi-daemon.service
        info "avahi-daemon restarted (config changed): $(systemctl is-active avahi-daemon.service)"
    elif ! systemctl is-active --quiet avahi-daemon.service; then
        systemctl start avahi-daemon.service || true
        info "avahi-daemon started: $(systemctl is-active avahi-daemon.service)"
    else
        skip "avahi-daemon config unchanged and running"
    fi

    if [ -x /etc/NetworkManager/dispatcher.d/90-kidsmedia-mdns ]; then
        info "dispatcher 90-kidsmedia-mdns installed (NetworkManager runs it on the next wlan0 event)"
    else
        info "WARNING: /etc/NetworkManager/dispatcher.d/90-kidsmedia-mdns is not executable"
    fi
    info "hotspot DNS snippet installed; it takes effect the next time the hotspot comes up"

    # The watchdog: enable the timer, and run it once so the status file exists.
    systemctl is-enabled --quiet kidsmedia-mdns-watchdog.timer 2>/dev/null \
        || { systemctl enable kidsmedia-mdns-watchdog.timer >/dev/null 2>&1; info "enabled the mDNS watchdog timer"; }
    if [ "$CHANGED_WATCHDOG_UNITS" -eq 1 ] || ! systemctl is-active --quiet kidsmedia-mdns-watchdog.timer; then
        systemctl restart kidsmedia-mdns-watchdog.timer
    fi
    local st=/run/kidsmedia-mdns.status
    if [ ! -f "$st" ] || [ $(( $(date +%s) - $(stat -c %Y "$st") )) -gt 120 ] || [ "$CHANGED_AVAHI" -eq 1 ]; then
        systemctl start kidsmedia-mdns-watchdog.service || true
    fi
    info "mDNS status: $(cat "$st" 2>/dev/null || echo 'not written yet')"
}

# ------------------------------------------------ 5c. Apple TV hand-off (#105) --
# pyatv in its own venv at /opt/kidsmedia-atv/venv. It sits OUTSIDE /opt/kidsmedia because deploy.sh rsyncs that folder with
# --delete, which would delete a venv inside it on every deploy. Wheels only (--only-binary=:all:): nothing compiles on a Pi Zero W.
# The venv is stamped with the hash of tools/atv-requirements.txt, so a re-run with the same pins does nothing.
# A failure here prints a warning and never fails the rest of provisioning: the player's Apple TV button just finds no helper.
ATV_DIR=/opt/kidsmedia-atv
ATV_CONF="$STATE_MOUNT/pyatv.conf"
atv_build() { # every step returns 1 on failure: `set -e` does not reach into a function called from an if
    local req="$1" venv="$ATV_DIR/venv" stamp="$ATV_DIR/requirements.sha256" want="$2"
    python3 -c 'import ensurepip' 2>/dev/null || DEBIAN_FRONTEND=noninteractive apt-get install -y python3-venv || return 1
    install -d -m 0755 "$ATV_DIR" || return 1
    rm -rf "$venv"
    python3 -m venv "$venv" || return 1
    "$venv/bin/pip" install --quiet --only-binary=:all: --no-input --disable-pip-version-check \
        --extra-index-url https://www.piwheels.org/simple -r "$req" || return 1
    "$venv/bin/python" -c 'import pyatv' || return 1
    chmod -R a+rX "$ATV_DIR" || return 1
    printf '%s\n' "$want" > "$stamp"
}
phase_atv() {
    say "5c. Apple TV hand-off (pyatv venv at $ATV_DIR/venv; docs/apple-tv.md)"
    local req="$HERE/tools/atv-requirements.txt" venv="$ATV_DIR/venv" stamp="$ATV_DIR/requirements.sha256" want have
    if [ ! -r "$req" ]; then
        info "WARNING: $req is missing; the Apple TV helper is not installed"
        return 0
    fi
    want=$(sha256sum "$req" | cut -d' ' -f1)
    have=$(cat "$stamp" 2>/dev/null || true)
    if [ -x "$venv/bin/python" ] && [ "$want" = "$have" ] && "$venv/bin/python" -c 'import pyatv' >/dev/null 2>&1; then
        skip "pyatv venv matches tools/atv-requirements.txt"
    else
        info "building the venv (the first build takes about 8 minutes on a Pi Zero W)"
        if atv_build "$req" "$want"; then
            info "pyatv venv ready: $("$venv/bin/python" -c 'import pyatv; print(pyatv.const.__version__)' 2>/dev/null)"
        else
            rm -rf "$venv" "$stamp"
            info "WARNING: the pyatv venv could not be built (no network, or a wheel is missing for this Pi); the rest of provisioning goes on."
            info "         The Apple TV button will find no helper until this phase succeeds: rerun provision.sh with the network up."
        fi
    fi
    # The pairing file is the owner's: tools/atv-credentials.sh puts it here. If it is there, keep it private to the service.
    if [ -f "$ATV_CONF" ]; then
        chown kidsmediastate:kidsmediastate "$ATV_CONF" 2>/dev/null || true
        chmod 600 "$ATV_CONF" 2>/dev/null || true
        info "pairing file $ATV_CONF ($(stat -c '%U:%G %a' "$ATV_CONF"))"
    else
        info "no pairing file yet: run tools/atv-credentials.sh (from the Mac) to set up an Apple TV"
    fi
}

# --------------------------------------------------------------- 6. overlay --
phase_overlay() {
    say "6. Read-only overlay root"
    local now; now=$(raspi-config nonint get_overlay_now || echo 1)
    if [ "$now" = "0" ]; then skip "overlay already enabled"; return 0; fi

    if [ "$WITH_OVERLAY" -ne 1 ]; then
        info "not enabling. Re-run with --with-overlay once everything else verifies."
        return 0
    fi

    cp -a /boot/firmware/cmdline.txt "$HERE/cmdline-pre-overlay.txt" 2>/dev/null || true
    raspi-config nonint enable_overlayfs
    raspi-config nonint enable_bootro
    info "overlay enabled. REBOOT REQUIRED."
    info "Recovery if it will not boot: mount the SD's FAT partition on any"
    info "machine and delete the boot=overlay token from cmdline.txt."
}

# ---------------------------------------------------------------- 7. verify --
phase_verify() {
    say "7. Verify"
    if [ -x "$HERE/verify/check-all.sh" ]; then
        bash "$HERE/verify/check-all.sh" || return 1
    else
        info "no verify/check-all.sh found; skipping"
    fi
}

# ------------------------------------------------------------------- main ----
if [ "$VERIFY_ONLY" -eq 1 ]; then
    phase_verify; exit $?
fi
if [ "$TLS_ONLY" -eq 1 ]; then
    phase_tls_only; exit $?
fi

preflight
phase_partitions
phase_files
phase_web
phase_bootconf
phase_tuning
phase_mounts
phase_state
phase_atv
phase_overlay

say "Done"
if phase_verify; then
    info "Provisioning complete and verified."
else
    info "Provisioning ran, but verification reported failures (see above)."
    info "The overlay checks are expected to fail until you run --with-overlay."
fi
