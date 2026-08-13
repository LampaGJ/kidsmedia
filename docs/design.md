# Design

Why this is built the way it is, what was rejected, and what is deliberately
out of scope.

## Threat model

Children have physical access. Power loss is frequent, deliberate, and
unpredictable. There is no battery telemetry — `/sys/class/power_supply/` is
empty on a Pi fed from a plain USB source — so the machine cannot detect
impending power loss and cannot shut down in response to it.

Every mitigation therefore assumes the shutdown is ungraceful and works to make
that outcome harmless, rather than trying to prevent it.

## The layers, in order of how much they matter

### 1. Read-only overlay root — the load-bearing one

The SD card is the only component that is not disposable. A media file lost to a
corrupt library is re-copied; a corrupt root filesystem is a reflash and a
rebuild.

`raspi-config`'s `enable_overlayfs` plus `enable_bootro` mounts `/` and
`/boot/firmware` read-only and directs all writes to a RAM-backed overlay that is
discarded at reboot. A yank cannot corrupt the SD card because nothing writes to
the SD card.

Overlay is copy-on-write, so existing files stay on the read-only lower layer and
cost no RAM. Only *new* writes consume it. On a 426 MiB Pi Zero W that is
comfortable — with one exception, covered below.

The accepted cost is real: **changes stop persisting.** Modifying the box means
disabling the overlay, rebooting, editing, re-enabling, rebooting. That is
correct for an appliance and deliberately inconvenient for tinkering. It is also
why this repository exists — a frozen box cannot be its own source of truth.

### 2. Journald must be capped, or the overlay starves

Under the overlay, log growth happens in RAM. Uncapped journals are the one
workload that will exhaust a 426 MiB box.

The drop-in is numbered `99-` on purpose. Raspberry Pi OS already defaults to
volatile storage in `/usr/lib/systemd/journald.conf.d/40-rpi-volatile-storage.conf`,
but a local `50-persistent.conf` had overridden it back to persistent with
`SystemMaxUse=64M`. A `10-` prefix loses to that file. Provisioning also deletes
the conflicting file outright.

That earlier override had a sound rationale — volatile logs mean a fault that
resets the box destroys its own evidence, which is exactly the failure being
diagnosed here. The overlay makes persistent journald unachievable regardless:
writes to `/var/log/journal` land in the RAM upper layer and vanish at reboot
whatever `Storage=` says. Preserving yank evidence requires putting the journal
on the ext4 state partition instead. See [roadmap.md](roadmap.md).

### 3. Read-only exFAT library

exFAT has no journal. An interrupted write can corrupt directory entries, and
the filesystem has no means to recover on its own.

exFAT is kept anyway, because the drive needs to be readable and writable on a
Mac or PC for bulk loading. The mitigation is to remove the exposure rather than
work around it: mount read-only, and make writability an explicit, temporary,
self-expiring state via `media-rw` and `media-ro`.

The 15-minute expiry is the mechanism that matters. It bounds the window during
which a power cut can damage the library to the minutes per week you are actually
loading media, and it does not depend on anyone remembering to run `media-ro`.

### 4. ext4 state partition

Under the overlay, `/var/cache` is RAM, so minidlna's index would be lost at
every power-up and force a full rescan of a USB 2.0 drive. That is the difference
between seconds and many minutes once a library is real.

A 16 GiB ext4 partition on the same drive holds it. ext4's journal recovers from
an interrupted write by design, which is precisely the guarantee exFAT lacks.

It mounts at `/srv/state` — deliberately a *sibling* of `/srv/media`, never a
child, so minidlna cannot index its own database.

### 5. Repair before mount

Every filesystem is checked before it is mounted: `fsck.exfat -y` for exFAT,
`e2fsck -p` for ext4. A drive returning dirty from another machine is repaired
automatically rather than mounted dirty and logged about.

This exists because it happened: a drive mounted with
`Volume was not properly unmounted. Some data may be corrupt. Please run fsck.`
and stayed that way, warning into a log nobody read.

### 6. The shutdown button

`dtoverlay=gpio-shutdown` on `GPIO3`. Wiring and rationale in
[hardware.md](hardware.md).

The design argument is behavioural rather than technical: if children are the
failure mode, the safe action must be more attractive than the unsafe one. A
prominent, satisfying button gets pressed. A hidden one does not, and the cable
gets pulled instead.

## Rejected approaches

### Boot from the USB drive

Not possible on a Pi Zero W. Its BCM2835 has no USB mass-storage boot; that
arrived with the Pi 3 and 2B v1.2.

The variant that *does* work on a Zero W — keeping `/boot` on the SD and pointing
`root=` at the USB drive — was rejected for two reasons. First, it solves a
problem the overlay already solved: the SD is never written, so its wear and
corruption exposure is already gone. Second, this exact drive has been observed
failing to enumerate at boot with `error -71` on the OTG port. With root on USB,
that failure stops being "no media this boot" and becomes "the machine does not
boot" — and on a portable box, a missing drive would mean no hotspot and no SSH
either.

### A UPS HAT

An I2C fuel gauge would allow a genuinely graceful shutdown at a low-charge
threshold, and it is the only way to get one. It was deferred in favour of the
button, which costs a few dollars and addresses the more common cause: a
deliberate yank.

Note that `GPIO3` is also I2C `SCL`. A UPS HAT would collide with the button, and
moving the button to another GPIO forfeits wake-from-halt.

### Reformatting the library as ext4

This would give the library a journal and remove the read-only dance entirely.
It was rejected because the drive must remain readable and writable on macOS,
which has no native ext4 support.

## Boot time

Media serving starts at roughly 28 seconds. The headline `systemd-analyze` figure
is much larger because it measures `multi-user.target`, which waits for
NetworkManager — but nothing user-facing waits behind it.

Two findings, both worth knowing if you adapt this:

- `nginx` was chained behind `network-online.target`, and therefore behind
  NetworkManager's roughly 70-second startup, despite binding `0.0.0.0` and
  needing no address to exist. A drop-in removes that dependency and moves
  time-to-serving from about 114 seconds to about 28.
- NetworkManager's own startup is dominated by `netplan generate` running several
  times at roughly 13 seconds each on this CPU, warning each time about
  permissions on `/lib/netplan/*.yaml`. Tightening those to `600` silences the
  warnings.

NetworkManager itself is left alone. It is what makes the hotspot failover work,
and on a portable box that is load-bearing.

## Non-goals

- **Graceful shutdown on power loss.** Impossible without battery telemetry the
  hardware does not have.
- **Protecting media files from loss.** The library is treated as reproducible.
  If it were not, it would need a journalled filesystem and a backup, which is a
  different project.
- **Multi-user access control.** Everything served is readable by anyone on the
  network. This is a children's media box on a home LAN.
- **Transcoding.** A Pi Zero W cannot. Store files in formats your clients play.
