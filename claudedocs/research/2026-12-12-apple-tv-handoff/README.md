# Apple TV hand-off: the spike on the box (issue #105, 2026-12-12)

Question: can the box (Raspberry Pi Zero W, Raspbian 13, Python 3.13.5, armv6l, 426 MB) run pyatv from wheels only?
Answer: yes. All 30 packages installed as prebuilt wheels from piwheels; nothing compiled.

Everything ran in `/srv/state/atv-spike/` on the box. The only network action against an Apple TV was a read-only scan.
Nothing was ever sent to an Apple TV.

| measure | value |
| --- | --- |
| pyatv | 0.18.0 (30 packages in `raw/freeze.txt`; sources in `raw/wheel-sources.txt`: 11 native `linux_armv6l` wheels, 19 pure Python) |
| `python3 -m venv` | 75 s, 46 MB peak |
| `pip install --only-binary=:all: pyatv` | 391 s, peak 142 MB |
| venv on disk | 63 MB |
| `import pyatv` | 13.8 s warm (`raw/import-plain.log`: 14.5 s, 47.6 MB peak); profile in `raw/importtime.txt` |
| `atvremote scan` (default 5 s listening) | 17.9 s, 48.9 MB peak |
| `tools/atv_bridge.py scan --json`, niced, 6 s listening | 21 s (`raw/bridge-scan.json`) |
| the same scan through a throwaway nginx and state service | about 26 s from the first request; the service held 19.8 MB (`raw/e2e.out`) |

The scan found 10 devices on this LAN. Three are Apple TVs, all offering Companion, none paired on this box:

| id | name | model | address |
| --- | --- | --- | --- |
| 7E:B5:15:82:42:13 | Projector Apple TV | Apple TV 4K (gen 2), tvOS 27.2.1 | 192.168.68.80 |
| 46:E4:CE:F7:C7:4A | Basement Apple TV | Apple TV 4, tvOS 26.6.1 | 192.168.68.81 |
| 8A:43:EA:33:BE:68 | Bedroom Apple TV | Apple TV 4K (gen 3), tvOS 27.2.1 | 192.168.68.92 |

The other seven are three HomePod minis, a HomePod, a Yamaha receiver, a Samsung monitor and a Mac. HomePods report tvOS too,
so the bridge picks Apple TVs by model, not by operating system. The credential fields in `raw/scan.txt` are redacted.

Files: `spike.sh` (the install and measure script, run on the box), `e2e-on-box.sh` (a throwaway nginx on port 18080 and a
throwaway state service on 18081 from the repo's files, with the real bridge and a real read-only scan; no live service touched),
`raw/` (the outputs).

What the numbers decided: the hard limits are scan 40 s and play 45 s (the brief said 20 s and 30 s, which a 14 s import
cannot meet), nginx waits 60 s, a play cancels a running scan, `?refresh=1` is throttled to once per 20 s, the unit's memory limit
is 160M, and the unit allows `AF_NETLINK`.
