# kidsmedia

A Raspberry Pi Zero W that serves a children's media library over DLNA and HTTP,
runs from a battery, and **survives having its power pulled at any moment**.

It is built for the environment it actually lives in: within reach of children,
on a USB battery bank, with no UPS and no way to detect impending power loss. So
it does not try to shut down gracefully. It makes an ungraceful shutdown
harmless instead.

## The idea

During normal operation, **nothing on persistent storage is mounted writable.**

- The SD card root is a read-only overlay. Writes go to RAM and are discarded at
  reboot, so a yank cannot corrupt the operating system.
- The media library is exFAT, mounted read-only. exFAT has no journal, so an
  interrupted write can corrupt it — and a filesystem never mounted writable
  cannot suffer that. A command opens a short, self-expiring write window when
  you actually need to load media.
- The one writable filesystem is a small ext4 partition. ext4's journal is
  designed for exactly this failure and recovers on its own.

A button wired to `GPIO3` provides a clean shutdown, on the theory that if
children are the failure mode, the safe action should be more attractive than
the unsafe one. Pressing a satisfying button beats yanking a cable.

## Hardware

- Raspberry Pi Zero W. Other Pis work; the Zero W is what this was built and
  tested on, and it constrains some choices — see [docs/design.md](docs/design.md).
- A USB SSD or flash drive for the library. Built against a Samsung T7 1 TB.
- A microSD card for the OS. Written once at install, read-only afterwards.
- A momentary, normally-open button and a 100 nF capacitor. See
  [docs/hardware.md](docs/hardware.md).
- Any USB power source. A battery bank works and makes the box portable.

Optional, and specced but not yet built:

- **Three WS2812B pixels** as a status indicator — the box has no screen, so
  every question about it otherwise needs an SSH session, which needs the network
  to be working. See [docs/led-status.md](docs/led-status.md).
- **A piezo buzzer** to confirm the shutdown button registered. See
  [docs/piezo.md](docs/piezo.md).

## Wiring the shutdown button

The button connects **`GPIO3` (physical pin 5)** to **`GND` (physical pin 6)**.
They sit directly across from each other at the end of the header, so a two-pin
jumper cannot be off by one in a way that matters.

```
 Raspberry Pi 40-pin header, pins 1-10
 (pin 1 is the SQUARE pad; every other pad is round)

        3V3  ▣ 1  ○ 2   5V
      GPIO2  ○ 3  ○ 4   5V
      GPIO3  ○ 5  ○ 6   GND     <-- the button goes here
      GPIO4  ○ 7  ○ 8   GPIO14
        GND  ○ 9  ○ 10  GPIO15
```

Wire the switch and the capacitor **in parallel** across those two pins:

```
   pin 5  (GPIO3) ─────┬──────────────┬─────
                       │              │
                    ┌──┴──┐      ┌────┴────┐
                    │100nF│      │  SWITCH │   momentary,
                    │ cap │      │   o  o  │   normally-open
                    └──┬──┘      └────┬────┘
                       │              │
   pin 6  (GND)   ─────┴──────────────┴─────
```

**No resistor.** `GPIO3` already has a 1.8 kΩ pull-up on the board, and the
device-tree overlay enables the internal pull-up as well.

**The capacitor is not optional.** That 1.8 kΩ pull-up makes a high-impedance
node, and the wire to the button is an antenna. Without filtering, induced noise
can pull the line low enough to register as a press — shutting down the one
machine whose entire purpose is not shutting down unexpectedly. Keep the run
under a metre and twist the pair as well.

**Why `GPIO3` and not another pin:** on most Pi models it also *wakes* the board
from halt, so one button does both shutdown and power-on. Verify that on your own
board rather than assuming it. The tradeoff is that `GPIO3` is also I2C `SCL`, so
it collides with any HAT that needs I2C.

### Soldering to a headerless Zero W

A plain Zero W ships with no header. You can fit a solderless hammer header, but
two wires soldered straight to the pads are neater if you are mounting the button
in an enclosure anyway.

1. **Confirm the pads before committing solder.** Pin 6 is ground and reads
   continuity to the HDMI shell and the USB connector shells. That check beats
   counting pads twice.
2. **Pin 6 sinks heat.** It ties into the ground pour, so a small iron at 300 °C
   heats the whole plane without the joint flowing — and holding it there longer
   is how pads lift. Use a chisel tip at 350–370 °C, in and out in two to three
   seconds. Pin 5 is an ordinary signal pad and behaves normally.
3. **Use stranded 26–28 AWG**, and hot-glue both joints once continuity checks
   out. A wire that tears loose takes the pad with it.

Full detail, including verification commands, is in
[docs/hardware.md](docs/hardware.md).

### GPIO assignments

All three add-ons, so nothing collides as you add them:

- **Shutdown button** — `GPIO3` (pin 5) and `GND` (pin 6). Required.
- **LED strip** — `GPIO10`/SPI MOSI (pin 19), `GND` (pin 20), 5 V from pin 2.
  Optional, [spec](docs/led-status.md).
- **Piezo** — `GPIO18`/PWM0 (pin 12) and `GND` (pin 14). Optional,
  [spec](docs/piezo.md).

**Each one takes its own ground pin, and that is not cosmetic.** A switching load
sharing a ground return with the button's high-impedance input causes phantom
presses, and a phantom press on `GPIO3` shuts the machine down. Every pair listed
above is physically adjacent on the header, so this costs nothing to get right.

Note that `GPIO3` is also I2C `SCL`, so the button rules out any HAT needing I2C —
including the UPS HAT that would be the only route to a genuinely graceful
shutdown on power loss.

## Quick start — from a freshly flashed card

Flash Raspberry Pi OS with Raspberry Pi Imager, and use its customisation dialog
to set the hostname, username, **wifi credentials**, and your SSH public key.
Wifi matters: the bootstrap needs a network.

Boot the Pi with the USB drive attached, then run one command:

```bash
ssh <user>@<hostname>.local
curl -fsSL https://raw.githubusercontent.com/LampaGJ/kidsmedia/main/bootstrap.sh | sudo bash -s -- --wipe-drive
```

That installs the prerequisites, clones this repository to `/opt/kidsmedia`, and
provisions the machine. `--wipe-drive` partitions the USB drive and **destroys
everything on it**; leave it off if the drive is already laid out.

For a genuinely hands-off first boot — useful when imaging several boxes — see
[firstboot/README.md](firstboot/README.md).

**Neither path enables the read-only overlay.** That is deliberate. Freezing a
box before you have verified it means any mistake — wrong wifi, no drive
attached, a failed partition step — leaves a machine you cannot fix over the
network, recoverable only by pulling the SD card. Verify first:

```bash
sudo /opt/kidsmedia/provision.sh --verify-only
sudo /opt/kidsmedia/provision.sh --with-overlay && sudo reboot
```

### Working from another machine instead

Once the root is read-only you cannot author config on the Pi, so the usual
workflow is to edit here and push:

```bash
git clone https://github.com/LampaGJ/kidsmedia.git && cd kidsmedia
cp deploy.conf.example deploy.conf     # set KIDSMEDIA_HOST
./deploy.sh --provision
```

`provision.sh` is **idempotent** — running it twice changes nothing the second
time. Both dangerous phases are opt-in and refuse to act without their flag:
`--wipe-drive` destroys the USB drive, `--with-overlay` freezes the root.

### `--wipe-drive` only acts on an unprovisioned drive

If both partition labels already exist, the partition phase skips regardless of
the flag. You cannot destroy a loaded library by leaving `--wipe-drive` in a
command you re-run. Verified by writing a canary file, running
`--provision --wipe-drive`, and confirming the file came back byte-identical.

To genuinely start over, clear a label first so the guard stops matching:

```bash
sudo wipefs -a /dev/sda2 /dev/sda3
sudo ./provision.sh --wipe-drive
```

### Provisioning with a library already loaded is safe

`--provision` never touches library contents. The only difference is time:
it restarts minidlna, which rescans, and a real library on a USB 2.0 link takes
a while. Nothing breaks; the DLNA index is just incomplete until it finishes.

Bulk-load media with the drive plugged into a computer directly rather than
through the Pi. That is roughly six times faster, and it is the reason the
library stays exFAT rather than becoming ext4. Afterwards, force a full rescan,
since a read-only mount generates no inotify events for changes made elsewhere:

```bash
sudo systemctl stop minidlna && sudo minidlnad -R && sudo systemctl start minidlna
```

Verify at any time:

```bash
./deploy.sh --verify
```

## What you get

- **DLNA** on `:8200` via minidlna, and a **web UI** on `:80` via nginx: a poster
  grid with search that opens each title in Infuse. See [docs/web-ui.md](docs/web-ui.md).
- The library drive mounts *at* the media root, so clients see your top-level
  folders (`Movies`, `TV Shows`) immediately rather than descending through a
  mount-point directory first.
- **WiFi failover** — joins your home network when in range, otherwise raises
  its own hotspot, so the box stays reachable and keeps serving away from home.
- **Automatic repair on mount.** Every filesystem is `fsck`'d before mounting,
  so a drive returning dirty from another machine is fixed rather than mounted
  dirty and left to rot.
- **A shutdown button** that halts cleanly and, on most boards, wakes the Pi again.

## Loading media

The library is read-only by default. Open a write window:

```bash
media-rw          # read-write, reverts automatically after 15 minutes
rsync -av ./Movies/ kidsmedia:/srv/media/Movies/
media-ro          # revert immediately
```

The window expires on its own, so the library cannot be left writable by
forgetting a command. That expiry is the point: it bounds the only period during
which a power cut can damage the library.

For bulk loading, plug the drive into a computer directly. A Pi Zero W's USB
controller has no scatter-gather, so the kernel refuses UAS and falls back to
plain `usb-storage` — roughly 16 MB/s write and 27 MB/s read. That is a host
limit, not a drive limit.

## Changing configuration

The root filesystem is read-only, so edits made on the box vanish at reboot.
**This repository is the source of truth.** Edit here, then deploy:

```bash
ssh kidsmedia 'sudo raspi-config nonint disable_overlayfs && \
               sudo raspi-config nonint disable_bootro && sudo reboot'
./deploy.sh --provision
./deploy.sh --verify
ssh kidsmedia 'sudo raspi-config nonint enable_overlayfs && \
               sudo raspi-config nonint enable_bootro && sudo reboot'
```

`deploy.sh` refuses to sync against a read-only root, so it cannot silently
write into an overlay that is about to be discarded.

## Documentation

- [docs/design.md](docs/design.md) — why each decision was made, what was
  rejected, and what is deliberately out of scope
- [docs/hardware.md](docs/hardware.md) — the button, wiring, and soldering
- [docs/operations.md](docs/operations.md) — runbook, recovery, troubleshooting
- [docs/web-ui.md](docs/web-ui.md) — the poster-grid web UI, its data bundle and the Infuse link
- [docs/roadmap.md](docs/roadmap.md) — known gaps and open decisions
- [docs/led-status.md](docs/led-status.md) — status indicator design *(draft, not built)*
- [docs/piezo.md](docs/piezo.md) — optional buzzer *(draft, not built)*
- [firstboot/README.md](firstboot/README.md) — unattended first boot

## Project status

Provisioned and verified on real hardware. What is **not** yet done, so nobody
mistakes the docs for a finished build:

- The read-only overlay is specced, scripted, and **not yet enabled** on the
  reference box. Everything else verifies green.
- The shutdown button is **not yet fitted**. `GPIO3` is configured and the input
  device registers; no switch is soldered.
- **No power-cut testing has been run.** Hardening that has not been yank-tested
  is not hardening, and this has not been.
- The LED indicator and piezo are **designs, not code.**

## Repository layout

- `bootstrap.sh` — one-command setup on a freshly flashed Pi. Clones, then provisions.
- `provision.sh` — the idempotent provisioner. Runs on the Pi, as root, and
  reads `rootfs/`, `config/` and `verify/` from beside itself, so the directory
  is the unit rather than the file.
- `deploy.sh` — syncs this directory to the Pi and invokes the provisioner.
  Optional; the Pi can clone and provision itself.
- `firstboot/` — systemd unit and instructions for an unattended first boot.
- `rootfs/` — mirrors the Pi's filesystem; rsynced to `/` as root.
- `config/` — templates installed on first run and never overwritten.
- `verify/check-all.sh` — every invariant, one `PASS`/`FAIL` per line.
- `t7-layout.sfdisk` — the reference partition table.

## A note on the checks

`verify/check-all.sh` was written before the implementation, against the final
target state, so it started red and went green as each piece landed. That was
not ceremony. It caught two failures that were otherwise invisible:

- A read-only mount check used `grep -w ro`, which matches the trailing `ro` in
  `errors=remount-ro` and therefore passed against a read-**write** filesystem.
  It sat in front of both headline claims of the project.
- `Storage=volatile` for the journal was silently overridden by another drop-in
  that sorted after it, so logs kept being written to disk. Under the overlay
  that would have consumed RAM until the box starved.

Both were live, and both reported success. A pass from a broken instrument is
not evidence of anything.

## License

MIT. See [LICENSE](LICENSE).
