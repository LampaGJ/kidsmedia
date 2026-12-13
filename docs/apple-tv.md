# Apple TV hand-off (issue #105)

The player has an Apple TV button. A child taps it, picks an Apple TV, and the film plays on that Apple TV, straight from the
box. The iPad is out of the picture: this is not AirPlay and not screen casting. The box tells Infuse on the Apple TV to open the
film's address, and Infuse pulls the file from nginx (`/media/`, Range requests) on its own.

This page is the box side (Part A). The screens are in [web-ui.md](web-ui.md).

## How it works

```
iPad page --GET /state/v1/atv/devices--> nginx --> tools/state_service.py   (answers from a cache, at once)
          --POST /state/v1/atv/play----> nginx --> state_service.py --nice -n 19--> tools/atv_bridge.py (venv, pyatv)
                                                                                      |  Companion protocol
Apple TV: Infuse opens http://<box address>/media/<path>  <------- launch ------------+
```

Importing pyatv costs 11 to 14 s of CPU on the Pi Zero W, so the bridge avoids it where it can (issue #106, "Slimming" below): a
scan imports nothing from pyatv, and a play imports only the Companion part.

- `tools/atv_bridge.py` runs under its own venv, `/opt/kidsmedia-atv/venv` (pyatv 0.18.0 and its 29 dependencies, all prebuilt
  wheels from piwheels, pinned in `tools/atv-requirements.txt`). The venv is outside `/opt/kidsmedia` because `deploy.sh` rsyncs
  that folder with `--delete`.
- `scan --json` lists the Apple TVs (model, not tvOS, decides: a HomePod also says tvOS). `ready` is true only when the pairing
  file holds Companion credentials for that device. It asks the network itself with the standard library (the same multicast DNS
  questions pyatv asks, the same id, name and model rules, and a plain read of the pairing file's JSON), so it never imports pyatv.
  Anything it does not understand (another pairing-file format, a socket error) makes it fall back to the pyatv scan.
- `play` finds the device, checks that Infuse (`com.firecore.infuse`) is installed, wakes a sleeping Apple TV and waits for it
  (a sleeping Apple TV refuses the link: home-control, 2026-12-02), then sends
  `infuse://x-callback-url/play?url=<the film's http URL, percent-encoded>&position=<whole seconds>`. It retries the launch once.
  This is what `atvremote --id <id> --protocol companion "launch_app=<link>"` does in home-control.
- The service guards the bridge (`AtvHub` in `tools/state_service.py`): it validates, builds the URL itself, and takes a lock.

## Contract (same origin, through nginx)

`GET /state/v1/atv/devices` answers at once from a cache:

```json
{ "ok": true, "scanning": false, "scanned_at": "2026-12-12T20:11:20Z",
  "devices": [ { "id": "7E:B5:15:82:42:13", "name": "Projector Apple TV", "model": "Apple TV 4K (gen 2)",
                 "address": "192.168.68.80", "ready": true, "reason": null } ] }
```

- `reason` is `"not_paired"` when `ready` is false. The id is opaque; the page sends it back unchanged.
- The cache lives 120 s. An empty or older cache starts one background scan, and the old list is served meanwhile.
- `?refresh=1` asks for a new scan. A refresh while a scan runs returns that same scan (never two at once). A refresh within 20 s of
  a finished scan returns the cache with `scanning` false, because the page asks on every press of the button and a scan still holds
  the box's one core (about 4 s now, about 20 s before #106, and about 20 s again if the scan falls back to pyatv). `scanning` goes
  false in the same instant the list is replaced.
- Any other `refresh` value is HTTP 400. A page on another site (`Sec-Fetch-Site: cross-site`) may not ask for a refresh (403).

`POST /state/v1/atv/play` with exactly `{ "id": "...", "path": "<the app's media path>", "position": 123.4 }` (`position` may be left
out; it means 0):

- Accepted: `{ "ok": true, "device": "Projector Apple TV" }`. That means the Apple TV accepted the launch.
- Refused: `{ "ok": false, "error": "<code>", "message": "<plain words>" }`. HTTP status is 200 for every code except
  `bad_request` (400). A cross-origin POST is 403, a bad body is 400 with `{"error": ...}` as everywhere in `/state/`.

| code | meaning |
| --- | --- |
| `bad_request` | wrong body shape, a bad id, a bad `position`, or a path that is not a plain relative `.mp4` or `.m4v` path under the media root |
| `not_found` | the id is not in the last scan, or the film is not on the box |
| `not_paired` | the Apple TV has no credentials (the popup's "Not set up") |
| `unreachable` | no route to it, the connection failed, the helper is not installed, or the Apple TV refused the link twice |
| `infuse_missing` | Infuse is not installed on that Apple TV |
| `busy` | another launch is running; one at a time |
| `timeout` | the helper did not finish in 45 s and was killed |

nginx gives these two routes a 60 s read timeout (the rest of `/state/` keeps 15 s) in both site files.

## What it costs on a Pi Zero W (measured 2026-12-12)

Raw numbers: `claudedocs/research/2026-12-12-apple-tv-handoff/`.

| | |
| --- | --- |
| install (one time) | 30 wheels, no compile; venv 75 s, `pip install` 391 s (peak 142 MB), 63 MB on disk |
| importing pyatv | 11 to 14 s, 47 MB peak (aiohttp, pydantic and the protocol modules); 17 s with a cold page cache |
| one scan | about 4 s as a bare process, 11 MB peak (was 20 to 23 s, 48 MB, before #106); the pyatv fallback still costs 20 s |
| one play | up to the launch: 11 to 14 s with the Companion-only import (was 14 to 17 s). Add the connect, up to 12 s to wake a sleeping Apple TV, and the launch. The old estimate was 20 to 35 s; expect about 3 s less (not measured end to end: that needs a real Apple TV) |
| the service itself | 20 MB |

So a tap on a film takes a while to reach the Apple TV, and the page shows a spinner meanwhile. A play request cancels a running
scan, because one core cannot import pyatv twice and still answer in time. The two limits are `ATV_SCAN_TIMEOUT_S` (40) and
`ATV_PLAY_TIMEOUT_S` (45) in `tools/state_service.py`. They stay where they were because they have to cover the fallbacks (the pyatv
scan, and the play with the full import), which cost what they always cost. A persistent bridge process would cut a play to about 5 s
but would hold about 50 MB all the time; that is not built (rung 4 of #106, the owner's call).

## Slimming (issue #106, measured 2026-12-12)

Evidence and method: `claudedocs/research/2026-12-12-atv-slim/`. Where the 14 s goes: it is CPU on a 1 GHz ARMv6 core, not disk.
All 1096 `.py` files in pyatv's venv have a `.pyc`, and Python reads them. About 767 modules load, mostly aiohttp, pydantic,
protobuf, zeroconf, requests and pyatv's own protocol modules.

- **Scan, no pyatv.** `atv_bridge.py` sends the same multicast DNS questions as pyatv, parses the answers with the standard library,
  applies the same id, name and model rules, and reads the pairing file's JSON for `ready`. The three real Apple TVs came back as
  the same JSON as the pyatv scan, field for field and in the same order (`raw/lean-scan-real-lan-*.json`, run twice). It listens at
  least 2.5 s, at most 4 s, and stops once the list has not changed for 1.5 s. A pairing file in another format, or any socket
  error, falls back to the pyatv scan.
- **Play, Companion only.** The bridge finds the Apple TV with a unicast question to the address the service sends (`--address`), then
  imports only the Companion protocol through a stand-in parent package. Any failure before the connect falls back to the full
  import. This saves about 1 s of the import (12.0 s to 10.9 s, median of five interleaved runs). The bridge also ends with
  `os._exit` after flushing its output, so the process no longer spends about 3 s winding down after the launch (about 1.8 s now).
- **Not proven:** a real play. The launch path is tested against a stub only. The box has pairings for the Projector and Basement
  Apple TVs since 2026-12-12, but nothing has been played yet. The owner's first real play shows whether the Companion-only path
  connects; if it does not, the fallback runs the old path.

## Turning it on (the owner, two commands)

1. `./deploy.sh --provision` builds the venv (about 8 minutes the first time; later runs skip it), installs the new nginx and
   service files and restarts the state service. Provisioning continues if the venv cannot be built; it prints a warning.
2. `tools/atv-credentials.sh copy-from <user@host-of-the-Pi-that-already-paired>` copies that Pi's `~/.pyatv.conf` to the box.
   Or pair fresh: `tools/atv-credentials.sh pair <id>` (the id is in the player's list or in `atvremote scan` output), then type the
   PIN the Apple TV shows. Run both on the Mac.

**Reading the PIN without the remote (measured 2026-12-12).** Xcode on the Mac already knows every Apple TV that was ever paired
with it, so `xcrun devicectl device capture screenshot --device "<name>" --destination <file>.png` takes a screenshot of that TV
(`xcrun devicectl list devices` names them). Start `tools/atv-credentials.sh pair <id>`; when it prints "Enter PIN on screen:" the
TV shows "Authenticate, your authentication code is:" and four digits; a screenshot shows them and you type them in. The capture
fails while the TV sleeps or its HDMI output is off ("Display reports zero-sized native size"); a pairing wakes the TV, which took
up to 25 s for the Basement one. A tvOS keyboard (a "Password" field) left open on the TV hides the PIN screen: press Back on its
remote first. The PNG is 4K and about 19 MB, so shrink it before looking at it (`sips -Z 1400 -s format jpeg in.png --out out.jpg`).

**Pinned for a reason:** `tools/atv-requirements.txt` holds `srptools==1.0.1`. srptools 2.0 made an argument keyword-only that pyatv
0.18.0 passes positionally, so a pairing with 2.0 fails after the PIN with "SRPClientSession.__init__() takes 2 positional
arguments but 3 were given". Playing does not use SRP. `tools/test_atv_requirements.py` fails if the pin moves to 2.x.

The file lands at `/srv/state/pyatv.conf`, owner `kidsmediastate`, mode 600. It is never printed. `./deploy.sh --verify` then runs
the read-only checks (the venv, a real scan, the endpoint). Nothing in the checks plays a film.

**To undo:** delete that one file (`ssh <box> sudo rm /srv/state/pyatv.conf`). Every Apple TV then reads "Not set up" and no launch
is possible. To remove the helper entirely, also delete `/opt/kidsmedia-atv`.

## The hotspot

When the box runs its own hotspot (`10.42.0.1`), no Apple TV is on that network, so the scan finds none and the page says so. The
Apple TV must be on the same network as the box. The URL uses the box's own address on the route to that Apple TV
(`ip route get <tv address>`), never a `.local` name.

## Security

- The play endpoint launches only a file under the media root, on an Apple TV that has credentials. It accepts no URL, no app and
  no scheme: the body is exactly `id`, `path`, `position`, and the server builds `http://<box address>/media/<encoded path>`.
- `path` must be relative, already normal, with no `.`, `..`, empty or dot-prefixed segment, no backslash or control character,
  end in `.mp4` or `.m4v`, and resolve (symlinks included) to a real file inside the media root, outside any dot-folder.
- `id` must match a strict pattern and be in the last scan. `position` must be a finite number and is clamped to 0 and above.
- The bridge runs as a list of arguments, never through a shell, with a clean environment, in its own process group (killed on the
  deadline), without the lock or the listening socket (`close_fds`; a probe test and a long-lived-child test in
  `tools/test_state_atv.py` cover the lock bug in home-control `docs/thx-clip.md`).
- The pairing file is read only by the bridge, never by the service, never logged, never saved by the bridge. Logs hold the device id
  and an outcome, never the URL.
- This is the same trust as the rest of `/state/`: any device on the box's network can call it. A cross-origin browser write is
  refused (the existing `Origin` check).

## Tests and checks

- `python3 -I tools/test_atv_bridge.py` (the bridge, a stub in place of pyatv) and `python3 -I tools/test_state_atv.py` (paths,
  ids, the URL, every error code, the cache, the lock, descriptors, HTTP). `bash tools/atv-credentials.test.sh` (fake files and a
  fake ssh only).
- `verify/check-all.sh` has an "apple tv hand-off" section (read-only).
- To run the bridge by hand on the box: `sudo -u kidsmediastate nice -n 19 /opt/kidsmedia-atv/venv/bin/python -I
  /opt/kidsmedia/tools/atv_bridge.py scan --json`.

## Two things only a real Apple TV can show

1. **Resume position.** The link carries `position=<seconds>`. Home-control found that Infuse keys its resume history by the URL
   text and kept resuming at its own place even with `position=0` (2026-11-26). If the first real play starts at the wrong
   place, set `KIDSMEDIA_ATV_CACHE_BUST=1` in the service's environment: the URL then ends in `?t=<epoch seconds>`, which nginx
   ignores and which makes Infuse treat every launch as a new file. It is off by default.
2. **The launch itself.** The play path is proven only against a stub. The first real play shows whether Infuse accepts the link
   from a Companion launch on that tvOS, and how long the wake takes.
