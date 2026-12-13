# Plan: a small Companion client for the Apple TV launch (issue #111)

Written before the first edit, after 14 reads of pyatv 0.18.0 and the bridge (cap 15).

## Doctrine-required test (named before the first edit)

- `python3 -I tools/test_companion_min.py` (new). Its normal tests need only the standard library and `cryptography`; the ones that
  need `cryptography` skip with a message when it is missing.
- Regression set, unchanged counts expected unless a test is added for the new record field: `test_atv_bridge.py` 78,
  `test_state_atv.py` 62, `test_state_service.py` 61, `test_mdns_probe.py` 9, `test_state_magic.py` 29, `test_state_setup.py` 19,
  `test_atv_requirements.py` 3, `bash tools/atv-credentials.test.sh` 56, `node --test tests/lib.test.mjs` 305 (from a clean copy of HEAD).
- Live compatibility test (needs pyatv 0.18.0): `tools/test_companion_min_live.py`, run in `/tmp/atv-min-venv`.

## What a play needs from pyatv (read, not guessed)

| step | pyatv source | what goes on the wire |
| --- | --- | --- |
| frame | `protocols/companion/connection.py` | 1 byte type, 3 bytes big-endian length, payload; once encrypted, length + 16 and the header is the AAD |
| OPACK | `support/opack.py` | pack with UID back-references, unpack of every tag |
| TLV8 | `auth/hap_tlv8.py` | tag, length, value; values over 255 bytes split |
| credentials | `auth/hap_pairing.py` | `ltpk:ltsk:atv_id:client_id`, four hex parts |
| pair-verify | `protocols/companion/auth.py`, `auth/hap_srp.py` (`initialize`, `verify1`, `verify2`) | M1 `PV_Start {_pd, _auTy 4}`, M2 reply, M3 `PV_Next {_pd}`, then HKDF-SHA512 keys `ClientEncrypt-main` / `ServerEncrypt-main` |
| session | `protocols/companion/api.py` | `_systemInfo`, `_sessionStart`, `TVRCSessionStart` |
| sleep state | `api.py` `fetch_attention_state`, `__init__.py` `CompanionPower` | `FetchAttentionState`, `_c.state` 1 = asleep |
| wake | `__init__.py` `turn_on`, `api.py` `hid_command` | `_hidC {_hBtS 2, _hidC 13}` |
| app list | `__init__.py` `CompanionApps`, `api.py` | `FetchLaunchableApplicationsEvent`, `_c` maps bundle id to name |
| launch | `api.py` `launch_app` | `_launchApp {_urlS: link}` |

Left out on purpose (pyatv sends them on connect, no play reads their answer): `_touchStart`, `_tiStart`, the `_iMC`,
`SystemStatus` and `TVSystemStatus` subscriptions. The sleep state is read by asking, not by listening.

## Decisions

1. One module `tools/companion_min.py`, asyncio streams, stdlib + `cryptography` (loaded by `load_crypto()`, so the pure parts import and test without it).
2. Any failure before the launch frame is written raises `CompanionFallback`; the bridge then runs the pyatv path. The client keeps `launch_written`, and the bridge refuses to fall back once it is true.
3. After the launch frame: an error reply is retried once after `RETRY_PAUSE_SECONDS`; a timeout or a lost connection raises `LaunchUnconfirmed` and is never retried.
4. `infuse_missing` is answered by the min path (the app list is a definitive answer); every other refusal before the launch falls back, so pyatv keeps the verdict (not_paired and so on).
5. The record of the lean lookup gains `companion_port`; no port, no min path.
6. The credentials and the stored `rp_id` are read from the pairing file by the bridge (`read_companion_credentials`) and passed to the client; no message holds them.
7. A `probe` subcommand of the bridge stops after the app list; it has no code path to a wake or a launch.

## Stages and budgets (150 min)

read and plan 25; OPACK, framing, pair-verify with golden tests 45; commands, frame comparison, fallbacks 40; bridge and Pi probe 25; docs and report 15.
