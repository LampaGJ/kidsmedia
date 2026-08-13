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

## Quick start

On a stock Raspberry Pi OS install with the drive attached:

```bash
git clone <this-repo> kidsmedia && cd kidsmedia
cp deploy.conf.example deploy.conf     # set KIDSMEDIA_HOST
./deploy.sh --provision --wipe-drive   # DESTROYS all data on the USB drive
# edit /etc/kidsmedia/wifi.conf on the Pi, then:
./deploy.sh --provision --with-overlay # freezes the root filesystem
```

Or run it directly on the Pi:

```bash
sudo /opt/kidsmedia/provision.sh --wipe-drive --with-overlay
```

`provision.sh` is **idempotent** — running it twice changes nothing the second
time. Both dangerous phases are opt-in and refuse to act without their flag:
`--wipe-drive` destroys the USB drive, `--with-overlay` freezes the root.

Verify at any time:

```bash
./deploy.sh --verify
```

## What you get

- **DLNA** on `:8200` via minidlna, and an **HTTP index** on `:80` via nginx.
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
- [docs/roadmap.md](docs/roadmap.md) — known gaps and open decisions

## Repository layout

- `provision.sh` — the idempotent provisioner. Runs on the Pi.
- `deploy.sh` — syncs this directory to the Pi and invokes the provisioner.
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
