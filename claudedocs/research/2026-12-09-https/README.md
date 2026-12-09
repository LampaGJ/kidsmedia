# HTTPS on the KidsMedia Pi (issue #39): evidence

Date: 2026-12-09. Owner hand-off: [docs/https.md](../../../docs/https.md). Not tested: a real iPad or iPhone
trusting the CA (nothing here can show that).

## Doctrine check, named before the first edit

`verify/verify-https.sh` (run on the Mac). Three modes:

```bash
verify/verify-https.sh baseline <dir>   # saved the plain-http responses BEFORE any change: baseline-http/
verify/verify-https.sh check [<dir>]    # 80 checks; with <dir> also diffs plain http against the baseline
verify/verify-https.sh cpu              # CPU on the Pi while one video streams
```

Before the first change on the Pi the baseline was captured (`baseline-http/`: headers without Date and a body
hash for `/`, `/healthz`, `/manifest.webmanifest`, `/data/library.json`, `/state/v1/health`, a dotfile 404,
and a 100 000-byte Range request for the first movie). The first red run was stopped by hand: with no
listener on 443 every https check waits for its timeout. The final run is `verify-check-5.txt`:
`passed=80 failed=0`, exit 0. (`verify-check-4.txt` is the run before the app-file rule below: 78 passed, 4 failed.)

On the Pi: `sudo /opt/kidsmedia/verify/check-all.sh` (`pi-check-all.txt`): 48 PASS, 2 FAIL. The 2 FAIL
are `root is read-only` and `overlay active`, the existing "expected to FAIL until Task 9" lines; the
overlay is off on this Pi (`raspi-config nonint get_overlay_now` prints 1). The 14 new https lines all PASS.

## What changed on the Pi (`pi-before.txt`, `pi-after.txt`)

- Backup of the whole nginx config first: `/var/backups/nginx-before-https-20261209-124135`.
- `diff -rq` of that backup against `/etc/nginx` now shows exactly two additions:
  `sites-available/kidsmedia-tls` and the symlink `sites-enabled/kidsmedia-tls`. The port 80 site file is
  untouched (the same bytes as the repo copy; `verify-https.sh` compares the md5).
- `/etc/ssl/kidsmedia/`: `server.key` root:www-data 640, `server.crt` and `ca.crt` (public) 644. No CA key.
- nginx was reloaded (`systemctl reload`, main PID unchanged), never restarted, after `nginx -t` passed.
- The root filesystem is read-write on this Pi (ext4 `rw,noatime`, overlay off), so no remount was needed and
  none was done. With the overlay on, `tools/make-local-ca.sh --deploy` refuses to run and says to disable it.
- Listening: `0.0.0.0:80`, `[::]:80`, `0.0.0.0:443`, `[::]:443`.

## Rollback drill (`rollback-drill.txt`)

A deliberately broken https site (an unknown directive) was put in the payload and `provision.sh --tls-only`
run. `nginx -t` failed, the https symlink was removed, nginx was reloaded, the script exited 1, and
`http://127.0.0.1/healthz` stayed 200. The good file was then restored and `--tls-only` re-enabled https
(exit 0). A new certificate that fails the test is put back by `make-local-ca.sh --deploy` the same way.

## Checks that passed (from `verify-check-5.txt`)

- `https://kidsmedia.local/` 200; `https://192.168.68.54/` 200 (IP in the SAN); `/healthz` ok;
  `/state/v1/health` ok; manifest type `application/manifest+json`; `library.json` valid; dotfiles 404.
- Range over https: 206, `Content-Range: bytes 0-99999/4697979099`, the first 100 000 bytes and a mid-file
  100 000 bytes have the same SHA-256 as over http.
- For all six probe paths http and https send the same body and the same headers (minus Date and validators).
- No HSTS on either scheme. http answers 200 with no `Location` header.
- State service: a same-origin write over https passes the origin check (400 for the deliberately empty
  body, not 403); a cross-origin one gets 403; the profile list is byte-identical over http and https; `whoami`
  over https reaches the service (400 on an empty fingerprint). No profile was written.
- `openssl s_client`: chain `kidsmedia.local <- KidsMedia Local CA`, `Verify return code: 0 (ok)`, TLS 1.3 by
  default (ChaCha20-Poly1305), TLS 1.2 accepted, TLS 1.1 refused, no OCSP response, TLS 1.2 session reused.
- SAN and hotspot: `openssl verify -verify_ip 10.42.0.1` passes against the CA and the control
  `10.42.0.2` is rejected; the SAN is `DNS:kidsmedia.local, DNS:kidsmedia, IP:10.42.0.1, IP:192.168.68.54`.
  This Mac cannot join the hotspot, so "listens on all interfaces" is shown by `0.0.0.0:443` and `[::]:443`
  in `ss -ltn` on the Pi (nginx `listen 443 ssl default_server`, no address given).
- Certificate: ECDSA P-256, CA:FALSE, keyUsage digitalSignature, EKU serverAuth, valid 790 days
  (Dec 9 2026 to Feb 6 2029; iOS limit is 825). CA: "KidsMedia Local CA", 10 years (to Dec 6 2036).

## Plain http against the baseline

Four of the six baseline files and the Range request are byte-identical after the change. Two of them,
`/` and `/manifest.webmanifest`, differ by ETag, Last-Modified and size, and the body hash, because another
agent ran `deploy.sh` at 12:46:21 and replaced the app files (the Pi's `app.js`, `index.html` and
`manifest.webmanifest` all carry that timestamp). That is a web deploy, not an nginx change. The script
therefore compares those two files' headers without the validators and skips their body hash; for their bodies
the proof is the http/https body parity above and the unchanged port 80 site file.

## Handshake time and CPU on the Zero W

Handshake (`curl -w time_appconnect - time_connect`, 8 fresh connections, pinned with `--resolve`):
**median 17 ms** (min 15, max 29); a plain TCP connect is 3 ms. Session resumption works.

`verify/verify-https.sh cpu`, `cpu.txt`. Whole-Pi CPU busy (100 minus idle, mean of six 1 s `top` samples)
while the Mac pulls one range of a 4.7 GB movie. Each variant ran twice; the numbers repeat within about 2 points.
The range was read once first, because the first read comes off the USB drive (`cpu-run1-cold-cache-confounded.txt`
was the run without that warm-up: http looked worse than https only because it read the cold disk).

| Stream | idle | http | https ChaCha20 | https AES-128-GCM |
|---|---|---|---|---|
| paced 1.5 MB/s (a high-bitrate 1080p movie) | 6 % | 28.0 / 28.1 % | 36.1 / 34.2 % | 35.2 / 35.3 % |
| unpaced (Wi-Fi limited) | 8 % | 61.9 / 62.5 % | 81.8 / 82.1 % | 81.5 / 79.7 % |

- Playing one video costs about **+7 points** over http (28 to 35 %, about a quarter more); nginx itself uses
  about 10 % of the core (0.3 % over http, which uses `sendfile`; with TLS nginx must read and encrypt each block).
- A flat-out download costs about **+19 points** (62 to 81 %). The Pi did not saturate (below 100 %), and the Wi-Fi
  link was the limit.
- ChaCha20 and AES-GCM are the same within noise here, so the ChaCha20-first order costs nothing and helps if a
  client lacks AES hardware.
- Two videos at once is the case to watch: about 2 x 7 points over http's cost, so still far from the single core's
  ceiling, but untested.

## Other findings

- `kidsmedia.local` takes about 5 s to resolve on this Mac (mDNS), for http and https alike, before and after.
  The check script pins the name to the Pi's address with `--resolve` so it does not wait on that.
- The Homebrew OpenSSL binaries get "No route to host" on the LAN from this shell (macOS local-network privacy);
  `curl` and `/usr/bin/openssl` work. The script uses `/usr/bin/openssl` for `s_client`.
- `deploy.sh` run from a tree that lacks these files (it uses `rsync --delete`) removes them from
  `/opt/kidsmedia` on the Pi. That happened once at 12:46:21 and the files were re-synced by hand. The live
  nginx config in `/etc/nginx` is not affected; only `provision.sh --tls-only` and the check need the
  payload. Landing the commit fixes it for every later deploy.
- Not verified (needs a real device): that iOS 26 accepts the profile and the certificate, that the profile
  installs with the wording in the doc, and that motion events arrive on the https page.
