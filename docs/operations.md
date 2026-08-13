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
