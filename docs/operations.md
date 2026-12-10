# Operations

Day-to-day use, recovery, and troubleshooting.

## Health check

```bash
./deploy.sh --verify
```

Every invariant, one `PASS`/`FAIL` per line, exit 0 only if all pass. Run it
after any change and after any unexpected reboot.

## Loading media

```bash
media-rw                                          # opens a 15-minute window
rsync -av ./Movies/ kidsmedia:/srv/media/Movies/
media-ro                                          # close it now
```

If you forget `media-ro`, the timer closes the window for you. Check its state:

```bash
systemctl is-active media-ro.timer   # active means a window is open
findmnt -no VFS-OPTIONS /srv/media   # ro or rw
```

`media-ro` refuses to close the window if a process still holds the filesystem
open, and prints what is holding it.

For bulk loading, unplug the drive and use a computer directly. See the
throughput note in the README.

## Adding or changing WiFi

Edit `/etc/kidsmedia/wifi.conf` on the Pi. It is installed once from
`config/wifi.conf.example` and never overwritten by provisioning, so your edits
survive.

To add the network itself:

```bash
sudo nmcli device wifi connect "<SSID>" password "<password>"
nmcli connection show          # note the connection name
```

Then set `HOME_SSID` and `HOME_CON` in `wifi.conf` to match.

To create the fallback hotspot:

```bash
sudo nmcli device wifi hotspot ifname wlan0 \
     con-name KidsMedia-Hotspot ssid KidsMedia password '<choose-one>'
sudo nmcli connection modify KidsMedia-Hotspot connection.autoconnect no
```

The failover script runs every two minutes. It prefers the home network, falls
back to the hotspot, and will not drop the hotspot while clients are connected.

## HTTPS

`https://kidsmedia.local` runs next to plain http (iOS needs a secure page for the motion sensors).
Setup for a device, renewing the certificate and turning it off: [https.md](https.md).

## State and one address

Favourites, the recently played list, watched marks and each profile's
preferences live **on the Pi**, per profile, so they are the same on every
device and on every address. The browser only keeps a cache.
Design and the full API: [state-api.md](state-api.md). The name and the
address layers: [one-address.md](one-address.md).

**Where the state lives.** `/srv/state/kidsmedia` on the ext4 state partition
(the T7's third partition), owned by `kidsmediastate`, mode 0750:
`profiles.json`, `profiles/<id>.json`, `magic-presets.json` (the shared scene
presets for magic mode, one list per video, #88) and `snapshots/<yyyy-mm-dd>/`
(one copy a day, the last 14 kept). The program is `tools/state_service.py`, run by
`kidsmedia-state.service` on `127.0.0.1:8081`; nginx serves it at `/state/`.

```bash
systemctl status kidsmedia-state
journalctl -u kidsmedia-state -n 50      # one line per request, no query strings
curl -s http://127.0.0.1/state/v1/health
```

**Back it up** (from your Mac, one command; it pulls a copy of the whole
folder):

```bash
rsync -a --rsync-path="sudo rsync" pi@kidsmedia.local:/srv/state/kidsmedia/ ./kidsmedia-state-backup/
```

To restore, stop the service, rsync the folder back, fix the owner and start
it again:

```bash
sudo systemctl stop kidsmedia-state
sudo rsync -a ./kidsmedia-state-backup/ /srv/state/kidsmedia/
sudo chown -R kidsmediastate:kidsmediastate /srv/state/kidsmedia
sudo systemctl start kidsmedia-state
```

**Remove a profile by hand.** The app and the API have no delete, on purpose:
a stray tap cannot remove a child's profile. An adult does it on the Pi.

```bash
sudo systemctl stop kidsmedia-state
cd /srv/state/kidsmedia
sudo cp -a . ../kidsmedia-before-removal      # a copy first
sudo rm profiles/<id>.json profiles/<id>.json.prev
# then delete that profile's object from profiles.json (one {"id": ...} entry):
sudo -u kidsmediastate nano profiles.json
sudo systemctl start kidsmedia-state
```

If `profiles.json` is edited into something invalid the service moves it aside
as `profiles.json.corrupt-<time>` and restores the previous copy, so a typo
costs the edit, not the data. Browsers that still hold that profile will show
it until they next load the profile list.

**A profile or its file looks wrong after a power cut.** The service checks
every file at start. A damaged file is renamed `<name>.corrupt-<time>` and the
previous copy (`<name>.prev`, then the newest daily snapshot) is put back; the
journal says which. Nothing needs doing; the `.corrupt-*` file is kept for you
to look at.

**Who is who.** There is one profile per device, made by the Pi the first time
a device opens the app (the Pi recognises it by its MAC address and a device
fingerprint, see [state-api.md](state-api.md)). Nobody picks one. Profile ids
look like `d-a1100aa714`, names like `iPad`, `iPad 2`, `iPhone`.

```bash
H=http://kidsmedia.local
curl -s $H/state/v1/profiles                     # list: id, name, emoji, colour
curl -s $H/state/v1/profiles/<id>/state          # what that profile has stored
```

**Rename a profile** (so "iPad 2" becomes "Mia's iPad"; only name, emoji and
colour change, and the profile keeps its identity and data):

```bash
curl -s -X PUT $H/state/v1/profiles/<id> -H 'Content-Type: application/json' \
  -d '{"name":"Mia","emoji":"🦊","color":"#ffd23f"}'
```

**Adopt: two profiles are really one person** (a new OS version changed the
fingerprint, or a twin device got attached to the wrong profile). `<from>`'s
data is merged into `<to>`, `<from>` is moved to `archived/`, and anything that
still uses `<from>` (or its fingerprint) now lands on `<to>`:

```bash
curl -s -X POST $H/state/v1/profiles/<to>/adopt -H 'Content-Type: application/json' \
  -d '{"from":"<from>"}'
```

**Archive and restore.** Nothing is deleted. When there are 200 profiles, the
device profile with the oldest activity is moved to
`/srv/state/kidsmedia/archived/`; so is a device profile unused for 400 days, and
the `<from>` of an adopt. Each has `<id>.profile.json` (the record) and
`<id>.json` (the state). To bring one back:

```bash
sudo systemctl stop kidsmedia-state
cd /srv/state/kidsmedia
sudo cp archived/<id>.json profiles/<id>.json
sudo -u kidsmediastate nano profiles.json   # add the record from archived/<id>.profile.json
                                            # to the "profiles" list; remove "<id>" from "aliases" if listed
sudo chown kidsmediastate:kidsmediastate profiles/<id>.json
sudo systemctl start kidsmedia-state
```

The device is then recognised by the fingerprint and MACs stored in that record.

**One address, three layers.** (1) The name: `http://kidsmedia.local`, found by
multicast DNS (mDNS); avahi publishes it, and the watchdog and the
NetworkManager dispatcher keep it on the Pi's current address when it moves
between the home Wi-Fi and its own hotspot. (2) The IP address: always works,
`http://10.42.0.1` on the hotspot, the router's lease at home. (3) The
hotspot's own DNS answers `kidsmedia.local` and `kidsmedia` too, but iOS and
macOS ask mDNS first for `.local`, so that is only a backstop.

**`kidsmedia.local` does not resolve on the hotspot.** Open
`http://10.42.0.1` instead; it is the same app and the same data. Then on the
Pi: `cat /run/kidsmedia-mdns.status` (`state=ok` and a recent `ts=` mean the Pi
is announcing correctly and the fault is between the phone and the Pi: turn the
phone's Wi-Fi off and on), and `journalctl -t kidsmedia-mdns -n 30`. A
successful status is a weak test, because the Pi checks itself; what it proves
and what it does not is in [one-address.md](one-address.md).

## Changing configuration

The root filesystem is read-only. Edits made on the box vanish at reboot.

```bash
ssh kidsmedia 'sudo raspi-config nonint disable_overlayfs && \
               sudo raspi-config nonint disable_bootro && sudo reboot'
# edit files in this repository
./deploy.sh --provision
./deploy.sh --verify
ssh kidsmedia 'sudo raspi-config nonint enable_overlayfs && \
               sudo raspi-config nonint enable_bootro && sudo reboot'
```

Check which mode the box is in:

```bash
sudo raspi-config nonint get_overlay_now   # 0 = overlay on, 1 = off
findmnt -no VFS-OPTIONS /                  # ro or rw
```

## Recovery

### The Pi will not boot after enabling the overlay

The overlay is a token in `cmdline.txt` on the FAT boot partition, which any
computer can read.

1. Power off, remove the SD card, mount it on another machine.
2. Open `cmdline.txt` on the small FAT partition.
3. Delete the `boot=overlay` token. Change nothing else — it is a single line and
   the parameters are space-separated.
4. Reinsert and boot. The root is writable again.

### The drive is missing or unreadable

The box boots without it. minidlna will not start — deliberately, since
`ConditionPathIsMountPoint=/srv/state` prevents it running without its database —
but SSH, WiFi, and the hotspot all work. Reattach the drive and the udev rule
mounts and repairs it automatically.

### The library mounted dirty

It should not, because `usb-media` repairs before mounting. If it happens:

```bash
sudo systemctl stop minidlna
sudo umount /srv/media
sudo fsck.exfat -y /dev/sda2
sudo /usr/local/bin/usb-media add sda2
```

### Rebuilding the whole box

Flash Raspberry Pi OS, enable SSH, then:

```bash
cp deploy.conf.example deploy.conf   # set KIDSMEDIA_HOST
./deploy.sh --provision --wipe-drive
# edit /etc/kidsmedia/wifi.conf on the Pi
./deploy.sh --provision --with-overlay
```

## Troubleshooting

### Something changed and then reverted at reboot

The overlay is on. That is what it does. Make the change in this repository and
deploy it.

### `deploy.sh` refuses to run

It found a read-only root and stopped rather than writing into an overlay that is
about to be discarded. Disable the overlay, reboot, and try again — the error
message contains the exact commands.

### The library will not go read-only

Something holds it open. `media-ro` prints the offender. Usually it is a shell
sitting in a directory on the drive.

### minidlna is not running

```bash
systemctl status minidlna
mountpoint -q /srv/state && echo state ok || echo state MISSING
```

If `/srv/state` is missing, minidlna is skipping deliberately. Check the drive.

### The library does not show new files

minidlna watches with inotify, but a read-only mount generates no events for
changes made elsewhere. After loading media, force a rescan:

```bash
sudo systemctl stop minidlna
sudo minidlnad -R
sudo systemctl start minidlna
```

### The box is on the network but you cannot find it

mDNS is unreliable on a machine that roams between a home network and its own
hotspot. Find it by MAC:

```bash
arp -an | grep -i "<the pi's wifi mac>"
```

Set `KIDSMEDIA_MAC` in `deploy.conf` and `deploy.sh` prints this hint for you
when the host is unreachable.

If the IP works but `kidsmedia.local` does not, see "State and one address"
above.

### Checking for power problems

```bash
vcgencmd get_throttled    # 0x0 = no undervoltage since boot
vcgencmd measure_temp
```

## Logs

Journald is volatile, so logs live in RAM and **do not survive a reboot**. This
is a deliberate consequence of the overlay; see the discussion in
[design.md](design.md) and the open item in [roadmap.md](roadmap.md).

While the box is up:

```bash
journalctl -u minidlna -n 50
journalctl -t usb-media -n 50      # every mount, repair, and skip decision
journalctl -t wifi-fallback -n 50
```

`usb-media` logs every decision it makes, which is the first place to look for
anything mount-related.
