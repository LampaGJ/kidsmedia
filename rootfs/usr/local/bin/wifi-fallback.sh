#!/bin/bash
# WiFi failover: join the home network when in range, otherwise run a hotspot,
# so the appliance stays reachable and keeps serving media away from home.
#
# Run by wifi-fallback.timer every 2 minutes.
#
# Configure in /etc/kidsmedia/wifi.conf. provision.sh installs that from
# config/wifi.conf.example on first run and never overwrites it afterwards.
set -u

CONF=/etc/kidsmedia/wifi.conf
# shellcheck source=/dev/null
[ -r "$CONF" ] && . "$CONF"

HOME_SSID="${HOME_SSID:-}"
HOME_CON="${HOME_CON:-}"
HOTSPOT_CON="${HOTSPOT_CON:-KidsMedia-Hotspot}"

if [ -z "$HOME_SSID" ] || [ -z "$HOME_CON" ]; then
    logger -t wifi-fallback "HOME_SSID/HOME_CON unset in $CONF; nothing to do"
    exit 0
fi

active=$(nmcli -t -f NAME connection show --active | grep -x -e "$HOME_CON" -e "$HOTSPOT_CON" || true)

# Home WiFi connected: nothing to do.
[ "$active" = "$HOME_CON" ] && exit 0

if [ "$active" = "$HOTSPOT_CON" ]; then
    # Never yank the hotspot while devices are watching something.
    clients=$(iw dev wlan0 station dump 2>/dev/null | grep -c '^Station' || true)
    [ "${clients:-0}" -gt 0 ] && exit 0
    # No clients: if home WiFi is in range, switch back (scan may fail in AP
    # mode on brcmfmac — then we simply stay in hotspot mode until reboot).
    if nmcli -t -f SSID device wifi list --rescan yes 2>/dev/null | grep -qx "$HOME_SSID"; then
        nmcli connection down "$HOTSPOT_CON"
        nmcli connection up "$HOME_CON" || nmcli connection up "$HOTSPOT_CON"
    fi
    exit 0
fi

# Connected to nothing: the radio may be wedged from a failed activation
# (observed: "802.1X supplicant took too long" leaves wlan0 unusable until a
# radio bounce). Reset it before any retry.
nmcli radio wifi off
sleep 3
nmcli radio wifi on
sleep 5

# Prefer home, fall back to hotspot.
if nmcli -t -f SSID device wifi list --rescan yes 2>/dev/null | grep -qx "$HOME_SSID"; then
    nmcli connection up "$HOME_CON" && exit 0
fi
nmcli connection up "$HOTSPOT_CON" || { nmcli radio wifi off; sleep 3; nmcli radio wifi on; sleep 5; nmcli connection up "$HOME_CON"; }
