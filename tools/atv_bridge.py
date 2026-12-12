#!/usr/bin/env python3
"""kidsmedia Apple TV bridge: scan for Apple TVs, or launch Infuse on one (issue #105).

@pocTriage: runs as a short subprocess of tools/state_service.py under the pyatv venv
(/opt/kidsmedia-atv/venv, built by provision.sh); covered by tools/test_atv_bridge.py with a stub in
place of pyatv. Never run by hand with real credentials in a shared shell: it prints no secret, but
the pairing file it reads is the owner's.

  atv_bridge.py scan --json [--storage FILE]
  atv_bridge.py play --id ID --url URL --position SECONDS [--address IP] [--storage FILE]

Both print exactly one JSON line and exit 0 when they could answer:
  scan: {"ok": true, "devices": [{id, name, model, address, ready, reason}]}
  play: {"ok": true, "device": "<name>"} or {"ok": false, "error": "<code>", "message": "..."}
`ready` is true only when the pairing file holds Companion credentials for that device.
A play error code is one of not_found, not_paired, unreachable, infuse_missing, timeout, bad_request.

The launch is what home-control's `atvremote --id <id> --protocol companion "launch_app=<deep link>"` does
(docs/thx-clip.md there): Infuse's x-callback-url, with the film's http URL percent-encoded inside it. The service
decides the URL; this program accepts only an http://<ipv4>/media/... URL and passes on nothing else.
"""
from __future__ import annotations

import argparse
import asyncio
import ipaddress
import json
import math
import re
import sys
from urllib.parse import quote, unquote, urlsplit

DEFAULT_STORAGE = "/srv/state/pyatv.conf"
INFUSE_BUNDLE_ID = "com.firecore.infuse"
SCAN_SECONDS = 6            # mDNS listening time for a full scan, after the 14 s it takes to import pyatv; the service kills the process at 40 s
FIND_SECONDS = 4            # unicast lookup of one known address before a launch
WAKE_SECONDS = 12           # a sleeping Apple TV refuses the deep link, so wake it and wait (home-control, 2026-12-02)
PLAY_BUDGET_SECONDS = 42    # the whole launch, import included; the service kills the process at 45 s
RETRY_PAUSE_SECONDS = 3
MEDIA_URL_RE = re.compile(r"http://(\d{1,3}(?:\.\d{1,3}){3})/media/[A-Za-z0-9._~%-]+(?:/[A-Za-z0-9._~%-]+)*(?:\?t=\d{1,12})?")
ID_RE = re.compile(r"[A-Za-z0-9][A-Za-z0-9:._-]{3,63}")


class Refusal(Exception):
    def __init__(self, code: str, message: str):
        super().__init__(code)
        self.code = code
        self.message = message


def deep_link(url: str, position: float) -> str:
    """infuse://x-callback-url/play?url=<the url, every reserved character percent-encoded>&position=<whole seconds>."""
    return "infuse://x-callback-url/play?url=%s&position=%d" % (quote(url, safe=""), int(position))


def check_url(url: str) -> str:
    m = MEDIA_URL_RE.fullmatch(url) if isinstance(url, str) else None
    if not m:
        raise Refusal("bad_request", "url must be http://<ipv4>/media/<encoded path>")
    try:
        ipaddress.IPv4Address(m.group(1))
    except ValueError:
        raise Refusal("bad_request", "url host must be an IPv4 address") from None
    if urlsplit(url).hostname != m.group(1):
        raise Refusal("bad_request", "url host must be an IPv4 address")
    if any(unquote(seg) in (".", "..") for seg in urlsplit(url).path.split("/")[2:]):
        raise Refusal("bad_request", "url path must not contain . or .. segments")
    return url


def check_position(text: str) -> float:
    try:
        v = float(text)
    except ValueError:
        raise Refusal("bad_request", "position must be a number of seconds") from None
    if not math.isfinite(v):
        raise Refusal("bad_request", "position must be a finite number")
    return max(v, 0.0)


def _load_pyatv():
    """Import pyatv late, so this file loads (and its pure functions are tested) without it."""
    import pyatv
    from pyatv import exceptions
    from pyatv.const import PowerState, Protocol
    from pyatv.storage.file_storage import FileStorage
    return pyatv, exceptions, Protocol, PowerState, FileStorage


def is_apple_tv(conf) -> bool:
    """By model, not by operating system: a HomePod reports tvOS too (seen on this LAN, 2026-12-12)."""
    model = getattr(conf.device_info.model, "name", str(conf.device_info.model))
    return model in ("Gen2", "Gen3", "Gen4", "Gen4K") or model.startswith("AppleTV")


def device_record(conf, Protocol) -> dict:
    svc = conf.get_service(Protocol.Companion)
    ready = svc is not None and bool(svc.credentials)
    return {"id": conf.identifier, "name": conf.name, "model": conf.device_info.model_str,
            "address": str(conf.address), "ready": ready, "reason": None if ready else "not_paired"}


async def do_scan(storage_file: str) -> dict:
    pyatv, _exc, Protocol, _ps, FileStorage = _load_pyatv()
    loop = asyncio.get_running_loop()
    storage = FileStorage(storage_file, loop)
    await storage.load()   # read only: this program never saves the file
    confs = await pyatv.scan(loop, timeout=SCAN_SECONDS, storage=storage)
    devices = [device_record(c, Protocol) for c in confs if is_apple_tv(c)]
    devices.sort(key=lambda d: (d["name"].lower(), d["id"]))
    return {"ok": True, "devices": devices}


async def _wake(atv, PowerState) -> None:
    """If the Apple TV reports Off, wake it and wait for On; Unknown or On goes straight on."""
    if atv.power.power_state != PowerState.Off:
        return
    await atv.power.turn_on()
    loop = asyncio.get_running_loop()
    until = loop.time() + WAKE_SECONDS
    while loop.time() < until and atv.power.power_state == PowerState.Off:
        await asyncio.sleep(0.5)


async def _launch(atv, link: str, exc) -> None:
    """Send the deep link; one retry after a pause, as home-control does."""
    refused = (exc.ProtocolError, exc.CommandError, exc.ConnectionLostError, exc.OperationTimeoutError)
    try:
        await atv.apps.launch_app(link)
    except refused:
        await asyncio.sleep(RETRY_PAUSE_SECONDS)
        await atv.apps.launch_app(link)


async def _play(args) -> dict:
    pyatv, exc, Protocol, PowerState, FileStorage = _load_pyatv()
    loop = asyncio.get_running_loop()
    storage = FileStorage(args.storage, loop)
    await storage.load()
    confs = await pyatv.scan(loop, timeout=FIND_SECONDS, identifier=args.id,
                             hosts=[args.address] if args.address else None, storage=storage)
    conf = next((c for c in confs if args.id in c.all_identifiers), None)
    if conf is None:
        raise Refusal("not_found", "the Apple TV did not answer the lookup")
    svc = conf.get_service(Protocol.Companion)
    if svc is None or not svc.credentials:
        raise Refusal("not_paired", "no Companion credentials for this Apple TV")
    try:
        atv = await pyatv.connect(conf, loop, storage=storage)
    except (exc.AuthenticationError, exc.NoCredentialsError, exc.InvalidCredentialsError):
        raise Refusal("not_paired", "the Apple TV did not accept the stored credentials") from None
    try:
        try:
            apps = await atv.apps.app_list()
        except exc.NotSupportedError:
            apps = None
        if apps is not None and not any(a.identifier == INFUSE_BUNDLE_ID for a in apps):
            raise Refusal("infuse_missing", "Infuse is not installed on this Apple TV")
        await _wake(atv, PowerState)
        await _launch(atv, deep_link(args.url, args.position), exc)
    finally:
        pending = atv.close()
        if pending:
            await asyncio.wait(pending, timeout=2)
    return {"ok": True, "device": conf.name}


async def do_play(args) -> dict:
    try:
        return await asyncio.wait_for(_play(args), PLAY_BUDGET_SECONDS)
    except asyncio.TimeoutError:
        raise Refusal("timeout", "the Apple TV did not answer in time") from None


def classify(e: BaseException) -> Refusal:
    """A failure that is not already a Refusal, by exception class name only (no message: it could hold a secret)."""
    name = type(e).__name__
    if name in ("AuthenticationError", "NoCredentialsError", "InvalidCredentialsError"):
        return Refusal("not_paired", name)
    if isinstance(e, (asyncio.TimeoutError, TimeoutError)) or name == "OperationTimeoutError":
        return Refusal("timeout", name)
    return Refusal("unreachable", name)


class _Parser(argparse.ArgumentParser):
    def error(self, message):   # one JSON line out, never a usage text on stderr
        raise Refusal("bad_request", "bad arguments")


def parse_args(argv):
    ap = _Parser(description="kidsmedia Apple TV bridge")
    sub = ap.add_subparsers(dest="cmd", required=True)
    sc = sub.add_parser("scan")
    sc.add_argument("--json", action="store_true", required=True)
    sc.add_argument("--storage", default=DEFAULT_STORAGE)
    pl = sub.add_parser("play")
    pl.add_argument("--id", required=True)
    pl.add_argument("--url", required=True)
    pl.add_argument("--position", default="0")
    pl.add_argument("--address", default=None)
    pl.add_argument("--storage", default=DEFAULT_STORAGE)
    return ap.parse_args(argv)


def run(argv) -> dict:
    try:
        args = parse_args(argv)
        if args.cmd == "scan":
            return asyncio.run(do_scan(args.storage))
        if not ID_RE.fullmatch(args.id):
            raise Refusal("bad_request", "id is not a valid Apple TV id")
        args.url = check_url(args.url)
        args.position = check_position(args.position)
        if args.address is not None:
            ipaddress.IPv4Address(args.address)
        return asyncio.run(do_play(args))
    except Refusal as r:
        return {"ok": False, "error": r.code, "message": r.message}
    except ValueError:
        return {"ok": False, "error": "bad_request", "message": "address must be an IPv4 address"}
    except Exception as e:  # noqa: BLE001 - one JSON line out, whatever went wrong; class name only
        r = classify(e)
        return {"ok": False, "error": r.code, "message": r.message}


def main(argv=None) -> int:
    out = run(sys.argv[1:] if argv is None else argv)
    sys.stdout.write(json.dumps(out, separators=(",", ":")) + "\n")
    return 0 if out.get("ok") else 1   # the JSON line carries the reason; the exit code only says whether it worked


if __name__ == "__main__":
    sys.exit(main())
