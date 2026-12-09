# HTTPS for the KidsMedia box

Issue #39. An iPad or iPhone only gives a web page its motion sensors (shake, tilt) when the page
is a secure page, which means an `https://` address. This adds `https://kidsmedia.local` next to
the plain `http://kidsmedia.local`. Nothing is taken away.

## What is not changed

- `http://kidsmedia.local` works exactly as before: same files, same headers, no redirect to https,
  no HSTS. The Shortcuts and the current home-screen app keep using it.
- A device that has not installed the certificate (below) can keep using http.
- The state service, the profiles and the favourites are the same on both addresses.

## What to do, once per device

The file to AirDrop from the Mac:

**`docs/KidsMedia-Local-CA.mobileconfig`**

(`docs/KidsMedia-Local-CA.crt` is the same certificate as a plain file; use it only if the profile
does not open.) It holds the public certificate of the family's own small certificate authority,
"KidsMedia Local CA". It installs that one certificate and nothing else. iOS shows it as
**Not Signed**; that is expected, because the profile is not signed by a paid Apple identity.

On the iPad or iPhone (iOS 26; the wording can differ a little between versions):

1. AirDrop the file to the device and accept it. A message says the profile was downloaded.
2. **Settings**, then **Profile Downloaded** at the top, then **Install** (top right). Enter the
   passcode, tap **Install** twice, then **Done**.
3. **Settings > General > About > Certificate Trust Settings**. Switch on **KidsMedia Local CA**
   under "Enable full trust for root certificates". Tap **Continue**.

Step 3 is the one people miss. Without it Safari still shows a warning.

## Check that it worked

Open **https://kidsmedia.local** in Safari. The page loads with no warning and the address bar
shows the lock. If Safari says the connection is not private, step 3 was skipped or the device
clock is wrong.

## The home-screen app

The https address is a different origin, so the home-screen icon for it is a new app:

1. Delete the old KidsMedia icon (it points at http).
2. Open `https://kidsmedia.local` in Safari, tap Share, then **Add to Home Screen**.

The browser's own storage (`localStorage`) does not carry over to the new icon. The things that
matter do come back, because they live on the Pi and the Pi recognises a device by its network
address and device fingerprint, not by the page's address: the per-device profile, favourites and
recently played. Open the app once on https and they appear.

## Take it off again

On the device: **Settings > General > VPN & Device Management > KidsMedia Local CA > Remove
Profile**. The http address keeps working.

To turn https off on the Pi without removing anything else:

```bash
ssh kidsmedia 'sudo rm /etc/nginx/sites-enabled/kidsmedia-tls && sudo nginx -t && sudo systemctl reload nginx'
```

Provisioning enables the https site again whenever `/etc/ssl/kidsmedia/server.crt` exists, so to
keep it off for good also remove that folder. The nginx configuration from before this change is
kept on the Pi in `/var/backups/nginx-before-https-20261209-124135`.

## Renewing the certificate

| What | Expires |
|---|---|
| Server certificate (on the Pi) | 6 February 2029 |
| KidsMedia Local CA (on the devices) | 6 December 2036 |

One command, from the repo on the Mac, renews the server certificate and installs it on the Pi
(it tests nginx first, reloads without a restart, and puts the old certificate back if the test fails):

```bash
tools/make-local-ca.sh --deploy
```

It reuses the existing CA, so the devices need nothing new. It is safe to run any time. The Pi's
`verify/check-all.sh` starts failing 30 days before the expiry. To read the date:
`openssl x509 -in ~/.kidsmedia-ca/server.crt -noout -enddate`.

When the Pi's address on the home network changes, edit the `SAN=` line in `tools/make-local-ca.sh`
and run the same command. The name `kidsmedia.local` keeps working either way.

## Where the keys are

- The CA private key and the server key are in `~/.kidsmedia-ca/` on the Mac (folder mode 700). They
  are never in the repo (`.gitignore` blocks `.kidsmedia-ca/`, `*.key`, `*.srl`) and never printed.
  Back the folder up. If it is lost, make a new CA and install it on the devices again.
- The Pi gets only the server certificate, the server key and the public CA certificate, in
  `/etc/ssl/kidsmedia/` (`root:www-data`, key mode 640). The CA key never goes to the Pi.
- Anyone holding the CA key can make a certificate this device would trust, so it stays on the Mac.

## How it is wired

- `rootfs/etc/nginx/sites-available/kidsmedia-tls` is a second site on port 443. Everything after its
  `server_name` line is identical to the port 80 site (`kidsmedia`); `verify/check-all.sh` fails if they
  drift. When you change one, change the other.
- `provision.sh` enables the https site only when the certificate and key exist (an enabled site with
  no certificate would stop nginx starting). `provision.sh --tls-only` does just that step.
- Cheap on a Pi Zero W: one ECDSA P-256 certificate, TLS 1.2 and 1.3, ChaCha20 first (the Zero W has no
  hardware AES), session cache and tickets, no OCSP stapling, HTTP/1.1.
- Fresh Pi: `./deploy.sh --provision`, then `tools/make-local-ca.sh --deploy`. If the read-only
  overlay is on, turn it off first ([operations.md](operations.md)); the deploy refuses to run on a
  read-only root.

## Checks

```bash
verify/verify-https.sh check claudedocs/research/2026-12-09-https/baseline-http   # from the Mac
./deploy.sh --verify                                                                # on the Pi, includes https
```

What only a real device can show: that iOS accepts the certificate, and that the motion sensors arrive.
Evidence and measurements: `claudedocs/research/2026-12-09-https/`.
