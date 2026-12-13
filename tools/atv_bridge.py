#!/usr/bin/env python3
"""kidsmedia Apple TV bridge: scan for Apple TVs, or launch Infuse on one (issue #105).

@pocTriage: runs as a short subprocess of tools/state_service.py under the pyatv venv
(/opt/kidsmedia-atv/venv, built by provision.sh); covered by tools/test_atv_bridge.py with a stub in
place of pyatv. Never run by hand with real credentials in a shared shell: it prints no secret, but
the pairing file it reads is the owner's.

  atv_bridge.py scan --json [--storage FILE]
  atv_bridge.py play --id ID --url URL --position SECONDS [--address IP] [--storage FILE]
  atv_bridge.py probe --id ID --address IP [--storage FILE]      (read only: connect, sleep state, app list, close; never wakes or launches)

Both print exactly one JSON line and exit 0 when they could answer:
  scan: {"ok": true, "devices": [{id, name, model, address, ready, reason}]}
  play: {"ok": true, "device": "<name>"} or {"ok": false, "error": "<code>", "message": "..."}
`ready` is true only when the pairing file holds Companion credentials for that device.
A play error code is one of not_found, not_paired, unreachable, infuse_missing, timeout, bad_request.
After a play (and after a refusal, up to where it stopped) it also writes one JSON line on stderr with the seconds each phase took:
{"phases": {"import": 10.9, "find": 4.6, "connect": 2.1, "apps": 1.2, "wake": 0.0, "launch": 0.4}} (issue #108). It holds numbers only:
no id, address, url or credential. The service logs it.

When the lean lookup found the Apple TV and its Companion port, a play first runs on tools/companion_min.py (issue #111: no pyatv
import); any failure before its launch frame starts the pyatv path instead, and none after (a second launch could start the film
twice). docs/apple-tv.md has the rule and the numbers.

The launch is what home-control's `atvremote --id <id> --protocol companion "launch_app=<deep link>"` does
(docs/thx-clip.md there): Infuse's x-callback-url, with the film's http URL percent-encoded inside it. The service
decides the URL; this program accepts only an http://<ipv4>/media/... URL and passes on nothing else.
"""
from __future__ import annotations

import argparse
import collections
import contextlib
import ipaddress
import json
import math
import os
import re
import select
import socket
import struct
import sys
import time
from urllib.parse import quote, unquote, urlsplit

DEFAULT_STORAGE = "/srv/state/pyatv.conf"
INFUSE_BUNDLE_ID = "com.firecore.infuse"
SCAN_SECONDS = 6            # mDNS listening time of the pyatv scan (the fallback), after the 14 s it takes to import pyatv
FIND_SECONDS = 4            # unicast lookup of one known address before a launch
WAKE_SECONDS = 12           # a sleeping Apple TV refuses the deep link, so wake it and wait (home-control, 2026-12-02)
PROBE_BUDGET_SECONDS = 20   # the read-only probe of #111
PLAY_BUDGET_SECONDS = 42    # the whole launch, import included; the service kills the process at 45 s
RETRY_PAUSE_SECONDS = 3
MEDIA_URL_RE = re.compile(r"http://(\d{1,3}(?:\.\d{1,3}){3})/media/[A-Za-z0-9._~%-]+(?:/[A-Za-z0-9._~%-]+)*(?:\?t=\d{1,12})?")
ID_RE = re.compile(r"[A-Za-z0-9][A-Za-z0-9:._-]{3,63}")


class Refusal(Exception):
    def __init__(self, code: str, message: str):
        super().__init__(code)
        self.code = code
        self.message = message


class PhaseTimer:
    """Seconds spent in each phase of a play (issue #108): import, find, connect, apps, wake, launch.

    `find` adds the standard-library lookup and the pyatv lookup; `detail` keeps that split (and any other sub-step) for the research
    probe. A phase that is cut short, by a refusal or by the budget, still records the time it ran. Numbers only."""
    ORDER = ("import", "find", "connect", "apps", "wake", "launch")

    def __init__(self, clock=time.monotonic):
        self.clock = clock
        self.seconds = {}
        self.detail = {}

    @contextlib.contextmanager
    def phase(self, name: str, detail: str | None = None):
        start = self.clock()
        try:
            yield
        finally:
            took = max(self.clock() - start, 0.0)
            self.seconds[name] = self.seconds.get(name, 0.0) + took
            if detail:
                self.detail[detail] = self.detail.get(detail, 0.0) + took

    def line(self) -> str:
        """The one stderr line, or "" when no phase ran (a refusal before any work)."""
        if not self.seconds:
            return ""
        doc = {"phases": {k: round(self.seconds[k], 2) for k in self.ORDER if k in self.seconds}}
        return json.dumps(doc, separators=(",", ":"))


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


# --- The scan without pyatv (issue #106) -------------------------------------------------------------------------
# Importing pyatv costs 14 s of CPU on the Pi Zero W, so the scan asks the network itself, with the standard library
# only: the same multicast DNS questions pyatv asks, the same reading of the answers, the same id, name and model rules
# (pyatv 0.18.0: core/scan.py, core/mdns.py, helpers.get_unique_id, support/device_info.py), and a plain read of the pairing
# file's JSON for the ready flag. Anything it does not understand raises, and run() then falls back to the pyatv scan.

LEAN_SCAN_SECONDS = 4       # most the scan without pyatv listens; the questions go out at once and then every second, as pyatv sends them
LEAN_MIN_SECONDS = 2.5      # it never stops before this (three rounds of questions), measured: every Apple TV answered within 0.7 s
LEAN_QUIET_SECONDS = 1.5    # after that it stops once the answer has not changed for this long
MDNS_GROUP = ("224.0.0.251", 5353)
SERVICE_TYPES = (           # the services pyatv asks for, in its order (the _airport type is left out: it never belongs to an Apple TV)
    "_device-info._tcp.local", "_sleep-proxy._udp.local",
    "_airplay._tcp.local", "_companion-link._tcp.local",
    "_appletv-v2._tcp.local", "_touch-able._tcp.local", "_hscp._tcp.local",
    "_mediaremotetv._tcp.local", "_raop._tcp.local",
)
T_A, T_PTR, T_TXT, T_SRV, T_ANY = 1, 12, 16, 33, 255
QUERIES_PER_MESSAGE = 3     # pyatv puts three service questions, and always the sleep-proxy one, in each message
Service = collections.namedtuple("Service", "type name address port properties")

# pyatv's device tables (support/device_info.py) and model names (convert.py), by the DeviceModel member name.
MODEL_BY_ID = {
    "AirPort4,107": "AirPortExpress", "AirPort10,115": "AirPortExpressGen2", "AppleTV1,1": "AppleTVGen1",
    "AppleTV2,1": "Gen2", "AppleTV3,1": "Gen3", "AppleTV3,2": "Gen3", "AppleTV5,3": "Gen4", "AppleTV6,2": "Gen4K",
    "AppleTV11,1": "AppleTV4KGen2", "AppleTV14,1": "AppleTV4KGen3", "AudioAccessory1,1": "HomePod",
    "AudioAccessory1,2": "HomePod", "AudioAccessory5,1": "HomePodMini", "AudioAccessorySingle5,1": "HomePodMini",
    "AudioAccessory6,1": "HomePodGen2",
}
MODEL_BY_INTERNAL_NAME = {
    "K66AP": "Gen2", "J33AP": "Gen3", "J33IAP": "Gen3", "J42dAP": "Gen4", "J105aAP": "Gen4K",
    "J305AP": "AppleTV4KGen2", "J255AP": "AppleTV4KGen3",
}
MODEL_TEXT = {
    "AppleTVGen1": "Apple TV 1", "Gen2": "Apple TV 2", "Gen3": "Apple TV 3", "Gen4": "Apple TV 4", "Gen4K": "Apple TV 4K",
    "HomePod": "HomePod", "HomePodMini": "HomePod Mini", "AirPortExpress": "AirPort Express (gen 1)",
    "AirPortExpressGen2": "AirPort Express (gen 2)", "AppleTV4KGen2": "Apple TV 4K (gen 2)", "Music": "Music/iTunes",
    "AppleTV4KGen3": "Apple TV 4K (gen 3)", "HomePodGen2": "HomePod (gen 2)",
}
PROTOCOL_ORDER = ("mrp", "dmap", "airplay", "raop", "companion")   # which service gives the device its id (BaseConfig.identifier)


class LeanUnsupported(Exception):
    """The lean scan met something it does not handle exactly as pyatv does: the pyatv scan decides instead."""


def _dns_name(data: bytes, pos: int):
    """One domain name, following compression pointers: (name, position after it)."""
    labels, end, hops = [], None, 0
    while True:
        if pos >= len(data):
            raise ValueError("truncated name")
        n = data[pos]
        if n == 0:
            pos += 1
            break
        if n & 0xC0 == 0xC0:
            if pos + 1 >= len(data):
                raise ValueError("truncated pointer")
            if end is None:
                end = pos + 2
            pos = ((n & 0x3F) << 8) | data[pos + 1]
            hops += 1
            if hops > 32:
                raise ValueError("pointer loop")
            continue
        if n & 0xC0:
            raise ValueError("reserved label type")
        raw = data[pos + 1:pos + 1 + n]
        if len(raw) < n:
            raise ValueError("truncated label")
        labels.append(raw.decode("idna") if raw[:4] == b"xn--" else raw.decode("utf-8"))
        pos += 1 + n
    return ".".join(labels), (end if end is not None else pos)


def _dns_txt(raw: bytes) -> dict:
    """TXT rdata as {lowercase key: bytes}; a key without = has an empty value, a nameless or non-ASCII key is skipped."""
    out, pos = {}, 0
    while pos < len(raw):
        n = raw[pos]
        chunk = raw[pos + 1:pos + 1 + n]
        pos += 1 + n
        if b"=" not in chunk:
            out[chunk.decode("ascii").lower()] = b""
            continue
        key, value = chunk.split(b"=", 1)
        if not key:
            continue
        try:
            out[key.decode("ascii").lower()] = value
        except UnicodeDecodeError:
            continue
    return out


def dns_records(data: bytes) -> list:
    """The answer and additional records of a reply: [(name, type, class, ttl, rdata)]. Raises ValueError on a broken packet.

    Like pyatv, the authority section is not read; A, PTR, SRV and TXT data are decoded, other types are kept raw."""
    if len(data) < 12:
        raise ValueError("short packet")
    _id, flags, qd, an, ns, ar = struct.unpack("!6H", data[:12])
    if not flags & 0x8000:
        raise ValueError("not a reply")
    pos = 12
    for _ in range(qd):
        _name, pos = _dns_name(data, pos)
        pos += 4
    out = []
    for i in range(an + ns + ar):
        name, pos = _dns_name(data, pos)
        if pos + 10 > len(data):
            raise ValueError("truncated record")
        rtype, rclass, ttl, rdlen = struct.unpack("!HHIH", data[pos:pos + 10])
        pos += 10
        if pos + rdlen > len(data):
            raise ValueError("truncated rdata")
        raw = data[pos:pos + rdlen]
        if rtype == T_PTR:
            rd = _dns_name(data, pos)[0]
        elif rtype == T_SRV:
            if rdlen < 7:
                raise ValueError("short SRV")
            priority, weight, port = struct.unpack("!3H", raw[:6])
            rd = {"priority": priority, "weight": weight, "port": port, "target": _dns_name(data, pos + 6)[0]}
        elif rtype == T_TXT:
            rd = _dns_txt(raw)
        elif rtype == T_A and rdlen == 4:
            rd = socket.inet_ntoa(raw)
        else:
            rd = bytes(raw)
        pos += rdlen
        if i < an or i >= an + ns:
            out.append((name, rtype, rclass, ttl, rd))
    return out


def _split_service_name(name: str):
    """'Living Room._airplay._tcp.local' -> ('Living Room', '_airplay._tcp', 'local'); ValueError if it is not a service name."""
    labels = name.split(".")
    for i in range(len(labels) - 1):
        if labels[i].startswith("_") and labels[i + 1].lower() in ("_tcp", "_udp"):
            return ".".join(labels[:i]) or None, labels[i] + "." + labels[i + 1], ".".join(labels[i + 2:])
    raise ValueError("not a service name")


def _decode_value(value: bytes) -> str:
    try:
        return value.replace(b"\xc2\xa0", b" ").replace(b"\x00\xa0", b" ").decode("utf-8")
    except Exception:  # noqa: BLE001 - pyatv falls back to the repr as well
        return str(value)


class ServiceParser:
    """pyatv's mdns.ServiceParser: records in, services out (a service is a name, a port, properties and a host address)."""

    def __init__(self):
        self.table = {}   # record name -> {type: [record, ...]}
        self.ptrs = {}    # service type -> instance name, for an answer that came without its SRV and TXT records

    def add(self, records) -> "ServiceParser":
        for rec in records:
            name, rtype, rd = rec[0], rec[1], rec[4]
            if rtype == T_PTR and name.startswith("_"):
                self.ptrs[name] = rd
            else:
                entry = self.table.setdefault(name, {}).setdefault(rtype, [])
                if rec not in entry:
                    entry.append(rec)
        return self

    def parse(self) -> list:
        results = {}
        for name, device in self.table.items():
            try:
                instance, service, domain = _split_service_name(name)
            except ValueError:
                continue
            srv = device[T_SRV][0][4] if T_SRV in device else None
            target = self.table.get(srv["target"], {}).get(T_A, []) if srv else []
            address = None
            for rec in target:
                candidate = ipaddress.IPv4Address(rec[4])
                if not candidate.is_link_local:
                    address = candidate
                    break
            txt = device[T_TXT][0][4] if T_TXT in device else {}
            results[name] = Service(service + "." + domain, instance, address, srv["port"] if srv else 0,
                                    {k: _decode_value(v) for k, v in txt.items()})
        for qname, real in self.ptrs.items():
            if real not in results:
                results[real] = Service(qname, real.split(".")[0], None, 0, {})
        return list(results.values())


def _dns_question(name: str, qtype: int, qclass: int = 0x8001) -> bytes:
    out = b""
    for label in name.split("."):
        raw = label.encode("utf-8")[:63]
        out += bytes([len(raw)]) + raw
    return out + b"\x00" + struct.pack("!HH", qtype, qclass)


def dns_queries(names, qtype: int) -> list:
    """The questions pyatv sends (create_service_queries): three names and the sleep-proxy name per message, QU bit set."""
    out = []
    for i in range(0, len(names), QUERIES_PER_MESSAGE):
        chunk = list(names[i:i + QUERIES_PER_MESSAGE]) + ["_sleep-proxy._udp.local"]
        out.append(struct.pack("!6H", 0x35FF, 0x0120, len(chunk), 0, 0, 0) + b"".join(_dns_question(n, qtype) for n in chunk))
    return out


class Listener:
    """What the questions got back, kept the way pyatv keeps it: per answering host, plus who must be asked again by name."""

    def __init__(self):
        self.sources = {}    # answering ip -> [deep sleep flag, ServiceParser]
        self.unicasts = {}   # answering ip -> follow-up questions (a host that answered with names only is asked for them one by one)
        self.accepted = set(SERVICE_TYPES)

    def feed(self, source: str, data: bytes) -> bool:
        """One datagram. True if it was one of ours to keep."""
        try:
            records = dns_records(data)
            services = ServiceParser().add(records).parse()
        except (ValueError, UnicodeError, struct.error):
            return False
        if not services or any(s.type not in self.accepted for s in services):
            return False    # a reply that also carries other services is not ours, as in pyatv
        sleeping = all(s.port == 0 for s in services)
        state = self.sources.setdefault(source, [False, ServiceParser()])
        state[0] = state[0] or sleeping
        state[1].add(records)
        if sleeping:
            self.unicasts[source] = dns_queries([s.name + "." + s.type for s in services], T_ANY)
        return True

    def answer(self) -> tuple:
        """What the scan would say so far (the Apple TVs and their ids), to tell whether a new reply changed it."""
        return tuple((d["id"], d["name"], d["model"], d["address"], d["companion"]) for d in discover(self) if is_apple_tv_model(d["model"]))

    def responses(self) -> list:
        """[(services, deep sleep, model text from _device-info)] in the order the hosts first answered."""
        out = []
        for deep_sleep, parser in self.sources.values():
            services = parser.parse()
            model = next((s.properties.get("model") for s in services if s.type == "_device-info._tcp.local"), None)
            out.append((services, deep_sleep, model))
        return out


def local_addresses() -> list:
    """The box's private IPv4 addresses (one question socket each), by the Linux interface address ioctl; [] if that fails."""
    out = []
    try:
        import fcntl
        probe = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
        try:
            for _index, name in socket.if_nameindex():
                try:
                    packed = fcntl.ioctl(probe.fileno(), 0x8915, struct.pack("256s", name.encode()[:15]))
                except OSError:
                    continue
                ip = ipaddress.IPv4Address(socket.inet_ntoa(packed[20:24]))
                if ip.is_private and not ip.is_loopback and not ip.is_link_local:
                    out.append(str(ip))
        finally:
            probe.close()
    except (ImportError, OSError, ValueError):
        return []
    return out


def listen(seconds: float, listener: Listener, addresses=None, clock=time.monotonic, group=MDNS_GROUP,
           min_seconds: float = LEAN_MIN_SECONDS, quiet: float = LEAN_QUIET_SECONDS, until=None) -> None:
    """Ask the network for the Apple TV services and feed every reply to the listener.

    Stops at `seconds`, or earlier: after `min_seconds`, once the answer has not changed for `quiet` seconds, or as soon as
    until(listener) is true (checked after each reply that was kept). `group` is where the questions go: the multicast group,
    or one host's address for a unicast lookup.
    One socket per local address, each on its own ephemeral port (so a reply comes straight back, as the repo's mdns-probe
    does, and avahi on the box keeps port 5353 to itself). The questions go out at once and then every second."""
    queries = dns_queries(SERVICE_TYPES, T_PTR)
    socks = []
    try:
        for addr in (local_addresses() if addresses is None else addresses) or [""]:
            s = socket.socket(socket.AF_INET, socket.SOCK_DGRAM, socket.IPPROTO_UDP)
            socks.append(s)
            s.setsockopt(socket.IPPROTO_IP, socket.IP_MULTICAST_TTL, 255)
            if addr:
                s.bind((addr, 0))
                s.setsockopt(socket.IPPROTO_IP, socket.IP_MULTICAST_IF, socket.inet_aton(addr))
            else:
                s.bind(("", 0))
        start = clock()
        deadline, next_send, last_change, seen = start + seconds, start, start, None
        while True:
            now = clock()
            if now >= deadline or (now - start >= min_seconds and now - last_change >= quiet):
                break
            if now >= next_send:
                for s in socks:
                    for q in queries:
                        s.sendto(q, group)
                    for ip, follow_ups in list(listener.unicasts.items()):
                        for q in follow_ups:
                            s.sendto(q, (ip, group[1]))
                next_send += 1.0
            wake = min(next_send, deadline, max(start + min_seconds, last_change + quiet))
            readable, _w, _x = select.select(socks, [], [], max(wake - now, 0))
            for s in readable:
                data, (source, _port) = s.recvfrom(9000)
                if listener.feed(source, data):
                    if until is not None and until(listener):
                        return
                    answer = listener.answer()
                    if answer != seen:
                        seen, last_change = answer, clock()
    finally:
        for s in socks:
            s.close()


def is_apple_tv_model(model) -> bool:
    """By model, not by operating system, as is_apple_tv does: a HomePod reports tvOS too. `model` is a DeviceModel member name."""
    return model in ("Gen2", "Gen3", "Gen4", "Gen4K") or (model or "").startswith("AppleTV")


def service_identity(stype: str, name: str, props: dict):
    """(protocol, device name, id) for one service, as pyatv's handlers and helpers.get_unique_id give them; None for a type that
    names no device (_device-info, _sleep-proxy)."""
    if stype == "_airplay._tcp.local":
        return "airplay", name, props.get("deviceid")
    if stype == "_companion-link._tcp.local":
        return "companion", name, props.get("rpmrtid")
    if stype == "_raop._tcp.local":
        parts = name.split("@", 1)
        return "raop", (parts[1] if len(parts) == 2 else parts[0]), (parts[0] if len(parts) == 2 else props.get("pk"))
    if stype == "_mediaremotetv._tcp.local":
        return "mrp", props.get("name", "Unknown"), props.get("uniqueidentifier")
    if stype == "_appletv-v2._tcp.local":
        return "dmap", props.get("name", "Unknown"), name.split("_")[0]
    if stype == "_touch-able._tcp.local":
        return "dmap", props.get("ctln", "Unknown"), name.split("_")[0]
    if stype == "_hscp._tcp.local":
        return "dmap", props.get("machine name", "Unknown"), props.get("machine id")
    return None


def service_model(stype: str, props: dict):
    """(raw model text, DeviceModel member name) one service tells about its device, as pyatv's device_info functions do."""
    key = {"_airplay._tcp.local": "model", "_companion-link._tcp.local": "rpmd", "_raop._tcp.local": "am"}.get(stype)
    if key and key in props:
        return props[key], MODEL_BY_ID.get(props[key])
    if stype == "_hscp._tcp.local":
        return None, "Music"
    return None, None


def discover(listener: Listener) -> list:
    """What pyatv.scan would return for these replies, reduced to what the bridge reports:
    [{id, name, model (member name), model_text, address, ids, companion, companion_port}]."""
    found, properties = {}, {}   # address -> {name, deep_sleep, internal model, services: [(protocol, id)]}; address -> {type: properties}
    for services, deep_sleep, model_text in listener.responses():
        for s in services:
            if s.address is None or s.port == 0:
                continue
            ident = service_identity(s.type, s.name, s.properties)
            if ident:
                protocol, name, uid = ident
                dev = found.setdefault(s.address, {"name": name, "internal": MODEL_BY_INTERNAL_NAME.get(model_text or ""), "services": {}, "ports": {}})
                dev["services"].setdefault(protocol, uid)   # a second service of one protocol merges into the first
                dev["ports"].setdefault(protocol, s.port)
            properties.setdefault(s.address, {})[s.type] = s.properties
    out = []
    for address, dev in found.items():
        raw, model = None, None
        for stype, props in properties[address].items():
            r, m = service_model(stype, props)
            raw = raw if raw is not None else r
            model = model if model is not None else m
        model = model or dev["internal"]
        ids = [i for i in dev["services"].values() if i is not None]
        if not any(dev["services"].values()):
            continue    # pyatv drops a device none of whose services carries an id
        ident = next((dev["services"][p] for p in PROTOCOL_ORDER if dev["services"].get(p) is not None), None)
        out.append({"id": ident, "name": dev["name"], "model": model, "address": str(address),
                    "model_text": raw if model is None and raw else MODEL_TEXT.get(model, "Unknown"),
                    "ids": ids, "companion": "companion" in dev["services"], "companion_port": dev["ports"].get("companion")})
    return out


def _read_pairing_entries(path: str) -> list:
    """The pairing file as [(identifiers, Companion credentials string or None, stored rp_id or None)], in file order. Reads JSON only:
    nothing is kept, printed or saved. A missing file is an empty list; anything that is not the format pyatv 0.18.0 writes raises
    LeanUnsupported (with a fixed word, never a value)."""
    try:
        with open(path, encoding="utf-8") as fh:
            doc = json.load(fh)
    except FileNotFoundError:
        return []
    except (OSError, ValueError) as e:
        raise LeanUnsupported(type(e).__name__) from None
    if not isinstance(doc, dict) or type(doc.get("version")) is not int or doc["version"] != 1 or not isinstance(doc.get("devices"), list):
        raise LeanUnsupported("pairing file format")
    out = []
    for dev in doc["devices"]:
        protocols = dev.get("protocols", {}) if isinstance(dev, dict) else None
        if not isinstance(protocols, dict) or not all(isinstance(v, dict) for v in protocols.values()):
            raise LeanUnsupported("pairing file format")
        ids = set()
        for name in ("airplay", "companion", "dmap", "mrp", "raop"):
            ident = protocols.get(name, {}).get("identifier")
            if ident is not None and not isinstance(ident, str):
                raise LeanUnsupported("pairing file format")
            if ident is not None:
                ids.add(ident)
        creds = protocols.get("companion", {}).get("credentials")
        if creds is not None and not isinstance(creds, str):
            raise LeanUnsupported("pairing file format")
        info = dev.get("info")
        rp_id = info.get("rp_id") if isinstance(info, dict) else None
        out.append((ids, creds, rp_id if isinstance(rp_id, str) and rp_id else None))
    return out


def read_pairing(path: str) -> list:
    """The pairing file as [(identifiers, has Companion credentials)], in file order (see _read_pairing_entries)."""
    return [(ids, bool(creds)) for ids, creds, _rp in _read_pairing_entries(path)]


def read_companion_credentials(path: str, ids) -> tuple:
    """(the Companion credentials string, the stored rp_id or None) of the first device in the pairing file that shares an identifier
    with `ids`, the same device the ready flag looks at. For companion_min only: the string goes straight to it and is never printed,
    logged or kept. LeanUnsupported when there is no such device or it has no credentials."""
    for dev_ids, creds, rp_id in _read_pairing_entries(path):
        if not dev_ids.isdisjoint(ids):
            if not creds:
                raise LeanUnsupported("no credentials")
            return creds, rp_id
    raise LeanUnsupported("no device")


def lean_devices(listener: Listener, storage_file: str, pairing=None) -> dict:
    """The scan answer from what the listener heard and the pairing file. Same fields, same order, same rules as do_scan."""
    pairing = read_pairing(storage_file) if pairing is None else pairing
    devices = []
    for dev in discover(listener):
        if not is_apple_tv_model(dev["model"]):
            continue
        settings = next((creds for ids, creds in pairing if not ids.isdisjoint(dev["ids"])), False)
        ready = bool(dev["companion"] and settings)
        devices.append({"id": dev["id"], "name": dev["name"], "model": dev["model_text"], "address": dev["address"],
                        "ready": ready, "reason": None if ready else "not_paired"})
    devices.sort(key=lambda d: (d["name"].lower(), d["id"]))
    return {"ok": True, "devices": devices}


def lean_scan(storage_file: str, seconds: float = LEAN_SCAN_SECONDS) -> dict:
    pairing = read_pairing(storage_file)    # first: a file this scan cannot read falls back at once, not after the listening
    listener = Listener()
    listen(seconds, listener)
    return lean_devices(listener, storage_file, pairing)


# --- The play without the whole of pyatv (issue #106) ------------------------------------------------------------
# A play needs only the Companion protocol, but `import pyatv` loads all five protocols and costs 14 s on the Pi Zero W.
# When this program can already tell, with the standard library, that the Apple TV answers at its address, is the one asked
# for, advertises Companion and has credentials in the pairing file, it imports pyatv with only Companion registered (a
# stub parent package: pyatv/__init__.py runs for real, its protocol list holds one entry). Anything that goes wrong before a
# command reaches the Apple TV starts again with the full import, so a mistake here cannot leave the feature dead.

LOOKUP_SECONDS = 2.5        # most the unicast lookup of one known Apple TV listens before a play; it stops at once when it has the answer


class LeanFallback(Exception):
    """The lean play cannot go on and has sent nothing to the Apple TV: start again with the full pyatv."""


def lookup_device(address: str, device_id: str, seconds: float = LOOKUP_SECONDS):
    """Ask the one Apple TV at `address` for its services (unicast mDNS, standard library). Its record as discover() gives it,
    or None if nothing at that address answered. Stops as soon as the record holds `device_id` and Companion."""
    listener = Listener()
    listen(seconds, listener, addresses=[""], group=(address, MDNS_GROUP[1]), min_seconds=seconds, quiet=seconds,
           until=lambda l: any(d["address"] == address and device_id in d["ids"] and d["companion"] for d in discover(l)))
    return next((d for d in discover(listener) if d["address"] == address), None)


def lean_lookup(args):
    """The record of the Apple TV at --address when a play can take the lean path, else None. It can, when the Apple TV answers
    the lookup, holds the id asked for, advertises Companion and the pairing file has Companion credentials for it (the same
    rule as the scan's ready flag). Never raises: if this cannot tell, the full pyatv decides, as before."""
    if not args.address:
        return None
    try:
        dev = lookup_device(args.address, args.id)
        if dev is None or args.id not in dev["ids"] or not dev["companion"]:
            return None
        has_credentials = next((creds for ids, creds in read_pairing(args.storage) if not ids.isdisjoint(dev["ids"])), False)
        return dev if has_credentials else None
    except Exception:  # noqa: BLE001
        return None


def _forget_pyatv() -> None:
    """Drop every pyatv module, so that the next `import pyatv` starts clean (third-party modules stay loaded: that is the saving)."""
    for name in [m for m in sys.modules if m == "pyatv" or m.startswith("pyatv.")]:
        del sys.modules[name]


def _load_pyatv_lean():
    """The same five things as _load_pyatv, from pyatv with only the Companion protocol registered.

    pyatv/__init__.py is run for real, so scan() and connect() are pyatv's own; only `pyatv.protocols` is a stub whose
    PROTOCOLS has the one entry. The other four protocols, and what only they need, never load. Raises LeanFallback on any
    failure, after removing what it loaded."""
    import importlib
    import importlib.util
    import types
    try:
        spec = importlib.util.find_spec("pyatv")
        pkg = importlib.util.module_from_spec(spec)
        sys.modules["pyatv"] = pkg
        protocols = types.ModuleType("pyatv.protocols")
        protocols.__path__ = [os.path.join(os.path.dirname(spec.origin), "protocols")]
        sys.modules["pyatv.protocols"] = protocols
        from pyatv.const import PowerState, Protocol
        companion = importlib.import_module("pyatv.protocols.companion")
        protocols.PROTOCOLS = {Protocol.Companion: types.SimpleNamespace(
            setup=companion.setup, scan=companion.scan, pair=companion.pair,
            device_info=companion.device_info, service_info=companion.service_info)}
        spec.loader.exec_module(pkg)
        from pyatv import exceptions
        from pyatv.storage.file_storage import FileStorage
        return pkg, exceptions, Protocol, PowerState, FileStorage
    except Exception:  # noqa: BLE001
        _forget_pyatv()
        raise LeanFallback("lean import failed") from None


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
    import asyncio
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
    import asyncio
    if atv.power.power_state != PowerState.Off:
        return
    await atv.power.turn_on()
    loop = asyncio.get_running_loop()
    until = loop.time() + WAKE_SECONDS
    while loop.time() < until and atv.power.power_state == PowerState.Off:
        await asyncio.sleep(0.5)


async def _launch(atv, link: str, exc) -> None:
    """Send the deep link; one retry after a pause, as home-control does."""
    import asyncio
    refused = (exc.ProtocolError, exc.CommandError, exc.ConnectionLostError, exc.OperationTimeoutError)
    try:
        await atv.apps.launch_app(link)
    except refused:
        await asyncio.sleep(RETRY_PAUSE_SECONDS)
        await atv.apps.launch_app(link)


# --- The play on the small Companion client (issue #111) ---------------------------------------------------------
# tools/companion_min.py speaks just the Companion steps a play needs and imports only `cryptography` (about 0.5 s on the Pi Zero W,
# against 9.5 s for pyatv). It runs first when the lean lookup gave an address and a Companion port. NO DOUBLE LAUNCH: every failure
# before its launch frame raises CompanionFallback and the pyatv path starts again; once the launch frame is written there is no
# fallback and no resend after a timeout or a lost connection (a second launch could start the film twice).

MIN_REFUSED_LAUNCH = "the Apple TV refused the link twice"


def _load_companion_min():
    """tools/companion_min.py (it sits next to this file), with its crypto loaded. LeanFallback if that fails for any reason."""
    try:
        module = sys.modules.get("companion_min")
        if module is None:
            import importlib.util
            spec = importlib.util.spec_from_file_location("companion_min", os.path.join(os.path.dirname(os.path.abspath(__file__)), "companion_min.py"))
            module = importlib.util.module_from_spec(spec)
            sys.modules["companion_min"] = module
            spec.loader.exec_module(module)
        module.load_crypto()
        return module
    except Exception:  # noqa: BLE001
        sys.modules.pop("companion_min", None)
        raise LeanFallback("companion_min import failed") from None


async def _play_min(args, record: dict, timer: PhaseTimer) -> dict:
    """The play on companion_min. `record` is the lean lookup's record of the Apple TV (address, ids, name, Companion port).
    Raises LeanFallback for every failure before the launch frame (nothing has been launched: pyatv starts again), Refusal for what
    the Apple TV itself answered (Infuse is missing, the launch was refused twice) and for what is not known after the launch frame
    went out (timeout, connection lost). `args.stop_after` (code only: "find", "apps") ends it early, as in _play_with."""
    port = record.get("companion_port")
    if type(port) is not int or not 0 < port < 65536:
        raise LeanFallback("no companion port")
    stop_after = getattr(args, "stop_after", None)
    if stop_after == "find":
        return {"ok": True, "device": record["name"], "stopped_after": "find"}
    with timer.phase("import"):
        cm = _load_companion_min()
    try:
        credentials, rp_id = read_companion_credentials(args.storage, record["ids"])
    except LeanUnsupported:
        raise LeanFallback("no readable credentials") from None
    client = None
    try:
        client = cm.CompanionClient(args.address, port, credentials, rp_id)
        del credentials
        with timer.phase("connect"):
            await client.connect()
        with timer.phase("connect", "state"):
            state = await client.attention_state()
        with timer.phase("apps"):
            apps = await client.app_ids()
        if INFUSE_BUNDLE_ID not in apps:
            raise Refusal("infuse_missing", "Infuse is not installed on this Apple TV")
        if stop_after == "apps":
            return {"ok": True, "device": record["name"], "stopped_after": "apps",
                    "state": {1: "asleep", 2: "screensaver", 3: "awake", 4: "idle"}.get(state, "unknown"), "apps": len(apps), "infuse": True}
        with timer.phase("wake"):
            if state == cm.STATE_ASLEEP:
                await client.wake()
                await client.wait_awake(WAKE_SECONDS)
        with timer.phase("launch"):
            await client.launch(deep_link(args.url, args.position), RETRY_PAUSE_SECONDS)
    except cm.CompanionFallback as e:
        if client is not None and client.launch_written:   # the module never does this; the rule is held here as well
            raise Refusal("unreachable", "the connection to the Apple TV failed after the launch was sent") from None
        raise LeanFallback("companion_min " + e.stage) from None
    except cm.LaunchRefused:
        raise Refusal("unreachable", MIN_REFUSED_LAUNCH) from None
    except cm.LaunchUnconfirmed as e:
        if e.reason == "timeout":
            raise Refusal("timeout", "the Apple TV did not confirm the launch in time") from None
        raise Refusal("unreachable", "the connection to the Apple TV dropped after the launch was sent") from None
    finally:
        if client is not None:
            for step, seconds in client.timings.items():
                timer.detail["connect_" + step] = seconds
            await client.aclose()
    return {"ok": True, "device": record["name"]}


async def _play(args, timer: PhaseTimer | None = None) -> dict:
    """The play, timed phase by phase (issue #108): the small Companion client first (#111), then pyatv with only Companion, then
    the full pyatv. Each step runs only when the one before it failed before anything reached the Apple TV's launch."""
    timer = PhaseTimer() if timer is None else timer
    with timer.phase("find", "lookup"):
        record = lean_lookup(args)
    if record is not None:
        try:
            return await _play_min(args, record, timer)
        except LeanFallback:
            pass
        try:
            with timer.phase("import"):
                loaded = _load_pyatv_lean()
            return await _play_with(args, loaded, True, timer)
        except LeanFallback:
            _forget_pyatv()
    with timer.phase("import"):
        loaded = _load_pyatv()
    return await _play_with(args, loaded, False, timer)


async def _play_with(args, loaded, lean: bool, timer: PhaseTimer | None = None) -> dict:
    """The launch. `lean`: pyatv holds only Companion, so the Apple TV is looked up by its address (the id was checked by
    lean_lookup) and anything unexpected before the connect raises LeanFallback.

    `args.stop_after` (set only by code, never by the command line: the research probe in
    claudedocs/research/2026-12-12-atv-play-latency/) ends the play after that phase and closes the connection, so a probe can time
    the import, find, connect and app list on a real Apple TV without a wake or a launch."""
    import asyncio
    timer = PhaseTimer() if timer is None else timer
    stop_after = getattr(args, "stop_after", None)
    pyatv, exc, Protocol, PowerState, FileStorage = loaded
    loop = asyncio.get_running_loop()
    storage = FileStorage(args.storage, loop)
    await storage.load()
    with timer.phase("find", "scan"):
        if lean:
            confs = await pyatv.scan(loop, timeout=FIND_SECONDS, hosts=[args.address], storage=storage)
            conf = next((c for c in confs if str(c.address) == args.address), None)
        else:
            confs = await pyatv.scan(loop, timeout=FIND_SECONDS, identifier=args.id,
                                     hosts=[args.address] if args.address else None, storage=storage)
            conf = next((c for c in confs if args.id in c.all_identifiers), None)
    if lean:
        svc = conf.get_service(Protocol.Companion) if conf is not None else None
        if svc is None or not svc.credentials:
            raise LeanFallback("lean lookup found nothing to connect to")
    else:
        if conf is None:
            raise Refusal("not_found", "the Apple TV did not answer the lookup")
        svc = conf.get_service(Protocol.Companion)
        if svc is None or not svc.credentials:
            raise Refusal("not_paired", "no Companion credentials for this Apple TV")
    if stop_after == "find":
        return {"ok": True, "device": conf.name, "stopped_after": "find"}
    try:
        with timer.phase("connect"):
            atv = await pyatv.connect(conf, loop, storage=storage)
    except (exc.AuthenticationError, exc.NoCredentialsError, exc.InvalidCredentialsError):
        raise Refusal("not_paired", "the Apple TV did not accept the stored credentials") from None
    try:
        try:
            with timer.phase("apps"):
                apps = await atv.apps.app_list()
        except exc.NotSupportedError:
            apps = None
        if apps is not None and not any(a.identifier == INFUSE_BUNDLE_ID for a in apps):
            raise Refusal("infuse_missing", "Infuse is not installed on this Apple TV")
        if stop_after == "apps":
            return {"ok": True, "device": conf.name, "stopped_after": "apps"}
        with timer.phase("wake"):
            await _wake(atv, PowerState)
        with timer.phase("launch"):
            await _launch(atv, deep_link(args.url, args.position), exc)
    finally:
        pending = atv.close()
        if pending:
            await asyncio.wait(pending, timeout=2)
    return {"ok": True, "device": conf.name}


async def do_play(args, timer: PhaseTimer | None = None) -> dict:
    import asyncio
    try:
        return await asyncio.wait_for(_play(args, timer), PLAY_BUDGET_SECONDS)
    except asyncio.TimeoutError:
        raise Refusal("timeout", "the Apple TV did not answer in time") from None


async def do_probe(args, timer: PhaseTimer) -> dict:
    """The read-only probe of #111: look the Apple TV up, connect on companion_min, read the sleep state and the app list, close.
    No wake and no launch: _play_min is given stop_after="apps", and the launch is never reached. The answer holds numbers and words only."""
    import asyncio
    args.stop_after = "apps"
    with timer.phase("find", "lookup"):
        record = lean_lookup(args)
    if record is None:
        raise Refusal("not_found", "the Apple TV did not answer the lookup or has no credentials")
    try:
        out = await asyncio.wait_for(_play_min(args, record, timer), PROBE_BUDGET_SECONDS)
    except LeanFallback as e:
        raise Refusal("fallback", str(e)) from None
    except asyncio.TimeoutError:
        raise Refusal("timeout", "the probe did not finish in time") from None
    out.pop("device", None)
    out["detail"] = {k: round(v, 3) for k, v in sorted(timer.detail.items())}
    try:
        import resource
        out["peak_rss_kb"] = resource.getrusage(resource.RUSAGE_SELF).ru_maxrss
    except (ImportError, OSError):
        pass
    return out


def classify(e: BaseException) -> Refusal:
    """A failure that is not already a Refusal, by exception class name only (no message: it could hold a secret)."""
    name = type(e).__name__
    if name in ("AuthenticationError", "NoCredentialsError", "InvalidCredentialsError"):
        return Refusal("not_paired", name)
    if isinstance(e, TimeoutError) or name == "OperationTimeoutError":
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
    pr = sub.add_parser("probe")
    pr.add_argument("--id", required=True)
    pr.add_argument("--address", required=True)
    pr.add_argument("--storage", default=DEFAULT_STORAGE)
    return ap.parse_args(argv)


def check_play_args(args):
    """The checks every play goes through; raises Refusal or ValueError."""
    if not ID_RE.fullmatch(args.id):
        raise Refusal("bad_request", "id is not a valid Apple TV id")
    args.url = check_url(args.url)
    args.position = check_position(args.position)
    if args.address is not None:
        ipaddress.IPv4Address(args.address)
    return args


def answer_for(e: BaseException) -> dict:
    """The one JSON answer for a play that ended in `e`: a refusal as it is, a bad address as bad_request, anything else by class name."""
    if isinstance(e, Refusal):
        return {"ok": False, "error": e.code, "message": e.message}
    if isinstance(e, ValueError):
        return {"ok": False, "error": "bad_request", "message": "address must be an IPv4 address"}
    r = classify(e)   # one JSON line out, whatever went wrong; class name only
    return {"ok": False, "error": r.code, "message": r.message}


def run(argv, timer: PhaseTimer | None = None) -> dict:
    timer = PhaseTimer() if timer is None else timer
    try:
        args = parse_args(argv)
        if args.cmd == "scan":
            try:
                return lean_scan(args.storage)
            except Exception:  # noqa: BLE001 - whatever the lean scan could not do, the pyatv scan (14 s slower) answers
                import asyncio
                return asyncio.run(do_scan(args.storage))
        if args.cmd == "probe":
            if not ID_RE.fullmatch(args.id):
                raise Refusal("bad_request", "id is not a valid Apple TV id")
            ipaddress.IPv4Address(args.address)
            import asyncio
            return asyncio.run(do_probe(args, timer))
        check_play_args(args)
        import asyncio
        return asyncio.run(do_play(args, timer))
    except Exception as e:  # noqa: BLE001
        return answer_for(e)


def write_answer(out: dict, timer: PhaseTimer) -> int:
    """The JSON answer on stdout and, when a phase ran, the phase line on stderr. The exit code only says whether it worked."""
    sys.stdout.write(json.dumps(out, separators=(",", ":")) + "\n")
    line = timer.line()
    if line:
        sys.stderr.write(line + "\n")
    return 0 if out.get("ok") else 1


def main(argv=None) -> int:
    timer = PhaseTimer()
    out = run(sys.argv[1:] if argv is None else argv, timer)
    return write_answer(out, timer)


if __name__ == "__main__":
    code = main()
    sys.stdout.flush()
    sys.stderr.flush()
    os._exit(code)   # the answer is out and flushed; skip the interpreter's teardown of ~700 modules, which takes 2 to 3 s on the Pi Zero W
