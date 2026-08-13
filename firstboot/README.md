# Unattended first boot

Two ways to go from a freshly flashed card to a provisioned appliance.

## Recommended: flash, boot, one command

Raspberry Pi Imager already does the hard part. In its customisation dialog set
the hostname, the username, your wifi credentials, and your SSH public key. Boot
the Pi, then:

```bash
ssh <user>@<hostname>.local
curl -fsSL https://raw.githubusercontent.com/LampaGJ/kidsmedia/main/bootstrap.sh | sudo bash -s -- --wipe-drive
```

This is the recommended path because you see the output, and a failure leaves a
working, writable Pi you can log into.

## Fully unattended

Use this when you are imaging several boxes and will not babysit them.

1. Flash the card with Raspberry Pi Imager, setting hostname, user, **wifi**,
   and SSH key. Wifi is not optional here — the bootstrap needs the network.
2. Mount the card's FAT boot partition on any computer.
3. Copy `kidsmedia-bootstrap.service` onto it.
4. Open `firstrun.sh`, which Imager wrote to the same partition, and insert these
   lines **before** its final `rm -f /boot/firmware/firstrun.sh`:

```bash
install -m 644 /boot/firmware/kidsmedia-bootstrap.service \
        /etc/systemd/system/kidsmedia-bootstrap.service
systemctl enable kidsmedia-bootstrap.service
rm -f /boot/firmware/kidsmedia-bootstrap.service
```

5. Boot the Pi. It provisions itself once the network is up, then disables the
   unit. Watch it with `journalctl -u kidsmedia-bootstrap -f`.

The unit installs rather than clones during `firstrun.sh` on purpose:
`firstrun.sh` runs very early, before wifi has associated, so a `git clone`
there fails on most boots. The unit waits for `network-online.target` instead.

## What is deliberately not automated

**The read-only overlay.** Neither path enables it.

Freezing a box on its first unattended boot means any mistake — wrong wifi, no
drive attached, a failed partition step — produces a machine that cannot be
fixed over the network. Recovery is pulling the SD card and editing
`cmdline.txt` on another computer.

Verify first, then freeze:

```bash
sudo /opt/kidsmedia/provision.sh --verify-only
sudo /opt/kidsmedia/provision.sh --with-overlay && sudo reboot
```
