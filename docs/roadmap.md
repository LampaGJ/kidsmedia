# Roadmap and open decisions

Known gaps, deliberate omissions, and decisions that are still open.

## Open: yank-surviving logs

Journald is volatile, so a fault that resets the box destroys its own evidence —
which is precisely the failure this project exists to handle. That is an
uncomfortable gap.

It is not simply a setting. Under the overlay, writes to `/var/log/journal` land
in the RAM upper layer and vanish at reboot no matter what `Storage=` says. The
option was removed by the architecture, not by preference.

The fix is to put the journal on the ext4 state partition, which survives yanks
and is not the SD card. Bind-mounting `/var/log/journal` to `/srv/state/journal`
would do it. The complication is ordering: the state partition mounts late, via
udev, long after journald starts, so journald needs a restart once it appears —
and logs written before that point still live only in RAM.

Not implemented, because a fragile mechanism in the boot path is a poor trade on
a box whose value is predictability.

## Open: getting WiFi credentials onto the box away from home

The box runs a hotspot when it cannot find a known network, so it stays
reachable. But joining a *new* network currently means SSH-ing in over that
hotspot and running `nmcli`, which is more friction than it should be.

**Apple-style password sharing is not available.** Apple's Wi-Fi password sharing
runs over AWDL plus a BLE advertisement, and the exchange is authenticated
against Apple ID with the requester matched in Contacts and the credential pulled
from iCloud Keychain. It is closed, signed, and has no public API. AWDL itself
has been reverse-engineered by the OWL project, but OWL is the transport layer
only — it does not include the password-sharing exchange, and it requires monitor
mode and injection, which would stop the radio doing the client and access-point
work the box depends on.

Two real options:

**A captive portal.** [balena-os/wifi-connect](https://github.com/balena-os/wifi-connect)
raises an access point, serves a page listing scanned networks, and writes the
chosen credentials into NetworkManager. It needs no app and fits the existing
hotspot naturally. Caveat: the project also appears under
`balena-io-experimental`, and an "experimental" org usually signals reduced
maintenance — verify its current state before depending on it.

**A credential drop-file.** The library drive already makes round trips to a
computer. Dropping a `wifi.txt` at its root, which the box reads on mount and
then deletes, needs no dependency at all and works entirely offline. It reuses
the `media-rw` flow that already exists.

These are not exclusive. The drop-file suits a drive that travels; the portal
suits arriving somewhere with only a phone.

## Designed, not built: LED status indicator

The box has no screen, so every question about it needs an SSH session, which
needs the network — circular exactly when something is wrong. Three WS2812B
pixels on the header answer the important ones at a glance, and a solid-white
final frame at halt gives the "safe to pull power" signal the project otherwise
lacks.

Spec, wiring and open decisions: [led-status.md](led-status.md). An optional
[piezo](piezo.md) confirms the shutdown button registered, which today is
indistinguishable from a bad solder joint for the ten seconds before the Pi
goes quiet.

## Deferred: a UPS HAT

An I2C fuel gauge is the only route to a genuinely graceful shutdown on power
loss, because it is the only way the machine can see it coming. A button was
chosen instead as it addresses the more common cause — a deliberate yank — for a
few dollars.

If this is revisited, note that `GPIO3` is also I2C `SCL`. A HAT would collide
with the button, and relocating the button to another GPIO forfeits
wake-from-halt.

## Deferred: boot time below roughly 28 seconds

Media serving starts at about 28 seconds, down from about 114 once `nginx` was
unchained from `network-online.target`. The remainder is dominated by
NetworkManager, whose startup is mostly `netplan generate` running several times
at roughly 13 seconds each on this CPU.

Removing NetworkManager's netplan integration in favour of plain keyfiles would
likely recover most of that. It was not attempted because the WiFi failover
depends on NetworkManager behaving exactly as it does now, and on a portable box
that is load-bearing. This is a real opportunity for anyone willing to test the
roaming behaviour carefully afterwards.

## Deferred: a watchdog

The Pi's hardware watchdog could restart the box if it wedges rather than
crashes. Not wired up, because no such wedge has been observed. Worth adding if
one ever is.

## Not planned

- **Transcoding.** A Pi Zero W cannot. Store files in formats your clients play.
- **Access control.** Everything served is readable by anyone on the network.
- **Protecting media files from loss.** The library is treated as reproducible.
  Making it durable would mean a journalled filesystem and a backup, which is a
  different project with different tradeoffs.
