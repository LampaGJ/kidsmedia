#!/usr/bin/env python3
"""kidsmedia state service: per-profile state held on the Pi (issue #14).

@pocTriage: becomes the committed kidsmedia-state systemd service (deployed to
/opt/kidsmedia/tools); the merge is deterministic and covered by
tools/test_state_service.py (commutativity, idempotence, replay of fixed seeds).

One file, standard library only (the Pi is an appliance, no pip). Runs as the
systemd unit kidsmedia-state, listens on 127.0.0.1:8081, and sits behind nginx
at /state/. The wire contract is documented in docs/state-api.md.

Design in one paragraph: the state is a map of key -> {"v": value, "at": ms}
per profile, merged last-writer-wins per key (greater `at` wins, ties broken by
the canonical JSON of the value, deletions are tombstones with "v": null kept
90 days). Every change is written atomically (tmp file, fsync, rename, fsync
dir) before the reply. A corrupt file is moved aside and the previous good copy
is restored, so a power cut never produces a crash loop.

Magic-mode scene presets (issue #88) are the one piece of state that is shared, not per
profile: one list of { t, preset } keyframes per video path in one file,
magic-presets.json, behind GET and PUT /v1/magic/presets?video=<media path>. It uses the
same atomic write, .prev copy, daily snapshot and corrupt-file recovery as the profile files.

Apple TV hand-off (issue #105): GET /v1/atv/devices (a cached scan, ?refresh=1 starts one) and POST
/v1/atv/play (validate, build the URL, launch through tools/atv_bridge.py). See the AtvHub section and docs/apple-tv.md.
"""
from __future__ import annotations

import argparse
import copy
import fcntl
import hashlib
import ipaddress
import json
import math
import os
import posixpath
import re
import shutil
import signal
import socket
import struct
import subprocess
import sys
import tempfile
import threading
import time
import traceback
import unicodedata
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import parse_qs, quote, urlsplit

VERSION = 1
MAX_BODY = 64 * 1024
MAX_DRAIN = 256 * 1024
MAX_ENTRIES = 5000
MAX_PROFILES = 200
IDLE_DAYS = 400
SEEN_REFRESH_S = 3600
MAX_MACS = 6
MAX_FPS = 6
MAC_MAX_IPS = 3
MAX_INT = 2 ** 53
TOMBSTONE_MS = 90 * 24 * 3600 * 1000
CLAMP_MS = 60 * 1000
SNAPSHOT_KEEP = 14
SETUP_TTL_MS = 24 * 3600 * 1000   # setup facts are forgotten 24 h after a device's last write
SETUP_MAX_DEVICES = 64
SETUP_MAX_FILE = 256 * 1024       # the CA files are a few KB; refuse anything absurd
DEFAULT_WEB_ROOT = "/opt/kidsmedia/web"
MAGIC_FILE = "magic-presets.json"
MAX_MAGIC_VIDEOS = 2000            # videos with at least one keyframe
MAX_MAGIC_KEYFRAMES = 64           # per video
MAX_MAGIC_BYTES = 4 * 1024 * 1024  # the whole file; 2000 videos of a few keyframes is about 13 MB, so this is the tighter cap
MAX_VIDEO_CHARS = 512
MAX_T = 86400                      # seconds: a keyframe time, one day
MAX_PRESET_BYTES = 2048            # compact JSON; a cutout preset with all four groups is about 500 (measured), 17-digit floats about 900
MAX_PRESET_MEMBERS = 16            # per object; the largest cutout group, filters, has 10
MAX_PRESET_DEPTH = 4               # object levels; cutout's { label, values: { group: { field } } } is 3
SETUP_STEPS = ("shortcut", "profile", "trusted")
SETUP_SEEN_STEPS = {"shortcut": "shortcut", "trust": "trusted"}   # ?step= value -> fact
SETUP_FILES = {"profile": ("KidsMedia-Local-CA.mobileconfig", "application/x-apple-aspen-config"),
               "crt": ("KidsMedia-Local-CA.crt", "application/x-x509-ca-cert")}

PROFILE_ID_RE = re.compile(r"[a-z0-9-]{1,24}")
KEY_RE = re.compile(r"[a-z]+:[ -~]{1,200}")
MEMBER_RE = re.compile(r"[A-Za-z0-9_.-]{1,32}")
COLOR_RE = re.compile(r"#[0-9a-fA-F]{6}")
DAY_RE = re.compile(r"\d{4}-\d{2}-\d{2}")
FP_RE = re.compile(r"[ -~]{1,200}")
FP_HASH_RE = re.compile(r"[0-9a-f]{16}")
MAC_RE = re.compile(r"(?:[0-9a-f]{2}:){5}[0-9a-f]{2}")

# Device profiles get a look from the fingerprint hash, so the same device always
# gets the same face. Fixed lists: changing them would change every device's look.
DEVICE_EMOJI = ["\U0001F98A", "\U0001F43C", "\U0001F438", "\U0001F981", "\U0001F42F", "\U0001F419",
                "\U0001F984", "\U0001F422", "\U0001F427", "\U0001F428", "\U0001F989", "\U0001F433"]
DEVICE_COLORS = ["#ffd23f", "#ff6b6b", "#4ecdc4", "#5b8def", "#a06cd5", "#ff9f1c", "#2ec4b6", "#e76f51"]
DEVICE_KINDS = {"ipad": "iPad", "iphone": "iPhone", "mac": "Mac", "android": "Android", "windows": "Windows"}


class ValidationError(ValueError):
    """A client payload (or a stored file) is not in the contract's shape."""


class ApiError(Exception):
    def __init__(self, status: int, message: str, allow: str | None = None):
        super().__init__(message)
        self.status = status
        self.message = message
        self.allow = allow


# ------------------------------------------------------------------ validation --

def _str_ok(s: str) -> bool:
    try:
        s.encode("utf-8")
    except UnicodeEncodeError:  # a lone surrogate from a "\ud800" escape
        return False
    return True


def _scalar_ok(x) -> bool:
    if x is None or isinstance(x, bool):
        return True
    if isinstance(x, int):
        return abs(x) <= MAX_INT
    if isinstance(x, float):
        return math.isfinite(x)
    if isinstance(x, str):
        return len(x) <= 200 and _str_ok(x)
    return False


def validate_value(v) -> None:
    """null, true/false, number, string <= 200 chars, or object of <= 8 scalars."""
    if _scalar_ok(v):
        return
    if isinstance(v, dict) and len(v) <= 8:
        for k, m in v.items():
            if not isinstance(k, str) or not MEMBER_RE.fullmatch(k) or not _scalar_ok(m):
                raise ValidationError("value object members must be scalars with simple names")
        return
    raise ValidationError("value must be null, boolean, number, short string or small flat object")


def validate_entry(key, entry) -> None:
    if not isinstance(key, str) or not KEY_RE.fullmatch(key):
        raise ValidationError("bad entry key: " + repr(str(key)[:40]))
    if not isinstance(entry, dict) or set(entry) != {"v", "at"}:
        raise ValidationError("entry must be an object with exactly v and at")
    at = entry["at"]
    if isinstance(at, bool) or not isinstance(at, int) or at < 0 or at > MAX_INT:
        raise ValidationError("at must be a non-negative integer (ms since epoch)")
    validate_value(entry["v"])


def validate_entries(entries) -> None:
    if not isinstance(entries, dict):
        raise ValidationError("entries must be an object")
    for k, e in entries.items():
        validate_entry(k, e)


def validate_profile_id(pid) -> str:
    if not isinstance(pid, str) or not PROFILE_ID_RE.fullmatch(pid):
        raise ValidationError("profile id must match [a-z0-9-]{1,24}")
    return pid


def _is_extender(ch: str) -> bool:
    o = ord(ch)
    return (unicodedata.category(ch) in ("Mn", "Me", "Mc") or ch == "‍"
            or 0x1F3FB <= o <= 0x1F3FF or 0xE0020 <= o <= 0xE007F)


def valid_emoji(s) -> bool:
    """One grapheme, at most 8 UTF-8 bytes, first base character not ASCII.

    The standard library has no grapheme segmenter, so this accepts a single
    base character plus variation selectors, skin tones, combining marks and
    ZWJ, or one pair of regional indicators (a flag). Eight bytes keeps out
    anything that is not one emoji.
    """
    if not isinstance(s, str) or not s or not _str_ok(s) or len(s.encode("utf-8")) > 8:
        return False
    bases = 0
    lone_ri = False
    for ch in s:
        if _is_extender(ch):
            if bases == 0:
                return False
            continue
        if unicodedata.category(ch)[0] in ("C", "Z"):
            return False
        if 0x1F1E6 <= ord(ch) <= 0x1F1FF:
            if lone_ri:
                lone_ri = False
                continue
            lone_ri = True
        else:
            lone_ri = False
        bases += 1
        if bases == 1 and ord(ch) < 0x80:
            return False
    return bases == 1


def validate_profile_body(body) -> dict:
    if not isinstance(body, dict) or set(body) != {"name", "emoji", "color"}:
        raise ValidationError("body must be an object with exactly name, emoji, color")
    name, emoji, color = body["name"], body["emoji"], body["color"]
    if (not isinstance(name, str) or not 1 <= len(name) <= 24 or not name.strip()
            or not _str_ok(name) or any(unicodedata.category(c)[0] == "C" for c in name)
            or "<" in name or ">" in name):
        raise ValidationError("name must be 1 to 24 printable characters, no < or >")
    if not valid_emoji(emoji):
        raise ValidationError("emoji must be one emoji of at most 8 bytes")
    if not isinstance(color, str) or not COLOR_RE.fullmatch(color):
        raise ValidationError("color must be #rrggbb")
    return {"name": name, "emoji": emoji, "color": color.lower()}


def validate_merge_body(body) -> dict:
    if not isinstance(body, dict) or set(body) != {"entries"}:
        raise ValidationError("body must be an object with exactly entries")
    validate_entries(body["entries"])
    return body["entries"]


def validate_state_doc(doc) -> dict:
    if (not isinstance(doc, dict) or doc.get("version") != VERSION
            or isinstance(doc.get("rev"), bool) or not isinstance(doc.get("rev"), int)
            or doc["rev"] < 0 or not isinstance(doc.get("entries"), dict)):
        raise ValidationError("not a state document")
    wall = doc.get("wall", 0)
    if isinstance(wall, bool) or not isinstance(wall, int) or not 0 <= wall <= MAX_INT:
        raise ValidationError("bad wall time")
    validate_entries(doc["entries"])
    if len(doc["entries"]) > MAX_ENTRIES:
        raise ValidationError("too many entries")
    return doc


def validate_fp(fp) -> str:
    if not isinstance(fp, str) or not FP_RE.fullmatch(fp) or not fp.strip():
        raise ValidationError("fp must be 1 to 200 printable ASCII characters")
    return fp


def _int_field(v) -> None:
    if isinstance(v, bool) or not isinstance(v, int) or not 0 <= v <= MAX_INT:
        raise ValidationError("bad number in a profile record")


def validate_profiles_doc(doc) -> dict:
    if (not isinstance(doc, dict) or doc.get("version") != VERSION
            or not isinstance(doc.get("profiles"), list) or len(doc["profiles"]) > MAX_PROFILES):
        raise ValidationError("not a profiles document")
    required = {"id", "name", "emoji", "color"}
    optional = {"kind", "fp_hash", "fps", "macs", "created", "seen"}
    seen = set()
    for p in doc["profiles"]:
        if not isinstance(p, dict) or not required <= set(p) <= required | optional:
            raise ValidationError("bad profile record")
        validate_profile_id(p["id"])
        validate_profile_body({k: p[k] for k in ("name", "emoji", "color")})
        if p.get("kind", "shared") not in ("device", "shared"):
            raise ValidationError("bad profile kind")
        if "fp_hash" in p and not (isinstance(p["fp_hash"], str) and FP_HASH_RE.fullmatch(p["fp_hash"])):
            raise ValidationError("bad fp_hash")
        fps = p.get("fps", [])
        if not isinstance(fps, list) or len(fps) > MAX_FPS:
            raise ValidationError("bad fps")
        for f in fps:
            validate_fp(f)
        macs = p.get("macs", {})
        if not isinstance(macs, dict) or len(macs) > MAX_MACS:
            raise ValidationError("bad macs")
        for m, ts in macs.items():
            if not isinstance(m, str) or not MAC_RE.fullmatch(m):
                raise ValidationError("bad mac")
            _int_field(ts)
        _int_field(p.get("created", 0))
        _int_field(p.get("seen", 0))
        if p["id"] in seen:
            raise ValidationError("duplicate profile")
        seen.add(p["id"])
    aliases = doc.get("aliases", {})
    if not isinstance(aliases, dict) or len(aliases) > 10 * MAX_PROFILES:
        raise ValidationError("bad aliases")
    for k, v in aliases.items():
        validate_profile_id(k)
        validate_profile_id(v)
    return doc


def validate_video(v) -> str:
    """A library path as the player holds it (`Movies/Up.mp4`, the same string as in `pos:<path>`).

    The path is only ever a key here and is never opened as a file, so the segment rule is
    about tidy keys, not traversal. `..` inside a file name ("Wait... what.mp4") is fine.
    """
    if (not isinstance(v, str) or not 1 <= len(v) <= MAX_VIDEO_CHARS or not _str_ok(v)
            or "\\" in v or any(unicodedata.category(c)[0] == "C" for c in v)):
        raise ValidationError("video must be 1 to %d printable characters, no backslash" % MAX_VIDEO_CHARS)
    if any(seg in ("", ".", "..") for seg in v.split("/")):
        raise ValidationError("video must be a path under /media without the /media/ prefix: "
                              "no leading or trailing /, no empty, . or .. segment")
    return v


def _preset_node(node, depth: int) -> None:
    if _scalar_ok(node):
        return
    if isinstance(node, dict) and 1 <= len(node) <= MAX_PRESET_MEMBERS and depth <= MAX_PRESET_DEPTH:
        for k, m in node.items():
            if not isinstance(k, str) or not MEMBER_RE.fullmatch(k):
                raise ValidationError("member names must match [A-Za-z0-9_.-]{1,32}")
            _preset_node(m, depth + 1)
        return
    raise ValidationError("values must be scalars or non-empty objects of at most %d members and %d levels, no arrays"
                          % (MAX_PRESET_MEMBERS, MAX_PRESET_DEPTH))


def validate_preset(p) -> dict:
    """A shallow JSON object. The service checks its shape and size, not the cutout schema: the client parses that."""
    if not isinstance(p, dict) or not p:
        raise ValidationError("must be a non-empty object")
    _preset_node(p, 1)
    if len(json.dumps(p, sort_keys=True, separators=(",", ":"))) > MAX_PRESET_BYTES:
        raise ValidationError("is over %d bytes" % MAX_PRESET_BYTES)
    return p


def validate_keyframes(kfs) -> list:
    """The list, sorted by t. Two keyframes with the same t are a 400, never merged."""
    if not isinstance(kfs, list) or len(kfs) > MAX_MAGIC_KEYFRAMES:
        raise ValidationError("keyframes must be a list of at most %d" % MAX_MAGIC_KEYFRAMES)
    out = []
    for i, kf in enumerate(kfs):
        if not isinstance(kf, dict) or set(kf) != {"t", "preset"}:
            raise ValidationError("keyframes[%d] must be an object with exactly t and preset" % i)
        t = kf["t"]
        # NaN and inf never get here (the JSON parser refuses the tokens), and 1e999 fails the range test.
        if (isinstance(t, bool) or not isinstance(t, (int, float)) or not 0 <= t <= MAX_T
                or (t == 0 and math.copysign(1, t) < 0)):
            raise ValidationError("keyframes[%d].t must be a number of seconds from 0 to %d" % (i, MAX_T))
        try:
            validate_preset(kf["preset"])
        except ValidationError as e:
            raise ValidationError("keyframes[%d].preset %s" % (i, e)) from None
        out.append({"t": t, "preset": kf["preset"]})
    out.sort(key=lambda k: k["t"])
    for a, b in zip(out, out[1:]):
        if a["t"] == b["t"]:
            raise ValidationError("two keyframes share t=%s" % a["t"])
    return out


def validate_magic_body(body) -> list:
    if not isinstance(body, dict) or set(body) != {"keyframes"}:
        raise ValidationError("body must be an object with exactly keyframes")
    return validate_keyframes(body["keyframes"])


def validate_magic_doc(doc) -> dict:
    """The stored file: shape only. The caps are enforced on write, so a lowered cap never discards data."""
    if (not isinstance(doc, dict) or set(doc) != {"version", "rev", "videos"} or doc["version"] != VERSION
            or isinstance(doc["rev"], bool) or not isinstance(doc["rev"], int) or doc["rev"] < 0
            or not isinstance(doc["videos"], dict)):
        raise ValidationError("not a magic presets document")
    for video, kfs in doc["videos"].items():
        validate_video(video)
        if not kfs or validate_keyframes(kfs) != kfs:   # never stored empty; always sorted
            raise ValidationError("bad keyframe list")
    return doc


def public_profile(p: dict) -> dict:
    """What the API shows: id, name, emoji, colour. kind, fingerprints and MACs stay on the Pi."""
    return {k: p[k] for k in ("id", "name", "emoji", "color")}


# ------------------------------------------------------------- who is calling --

def trusted_client_ip(peer: str, header: str | None):
    """The client address nginx saw (X-Real-IP), trusted only when nginx itself is the peer."""
    if peer not in ("127.0.0.1", "::1") or not header:
        return None
    try:
        ip = ipaddress.ip_address(header.strip())
    except ValueError:
        return None
    return str(ip) if ip.version == 4 else None   # ARP only knows IPv4


def _arp_rows(arp_text: str):
    rows = []
    for line in arp_text.splitlines()[1:]:   # first line is the column header
        f = line.split()
        if len(f) < 4:
            continue
        try:
            flags = int(f[2], 16)
        except ValueError:
            continue
        mac = f[3].lower()
        if not (flags & 0x2) or not MAC_RE.fullmatch(mac) or mac == "00:00:00:00:00:00":
            continue
        rows.append((f[0], mac))
    return rows


def _gateway_ips(route_text: str):
    out = set()
    for line in route_text.splitlines()[1:]:
        f = line.split()
        if len(f) >= 4 and f[1] == "00000000":
            try:
                out.add(socket.inet_ntoa(struct.pack("<L", int(f[2], 16))))
            except (ValueError, struct.error):
                pass
    return out


def live_macs(arp_text: str) -> set:
    """Every MAC with a complete ARP row right now: the devices visible on this network."""
    return {mac for _, mac in _arp_rows(arp_text)}


def mac_for_ip(ip, arp_text: str, route_text: str):
    """The MAC of a directly attached client, or None when it cannot be trusted as one device.

    None when: there is no complete ARP row for the address (a routed client has none), the
    MAC is zero or broadcast, belongs to the default gateway, or shows up for more than 3
    different addresses (a router or a proxy-ARP device standing in for others).
    """
    if not ip:
        return None
    rows = _arp_rows(arp_text)
    mac = next((m for a, m in rows if a == ip), None)
    if mac is None or mac == "ff:ff:ff:ff:ff:ff" or int(mac[:2], 16) & 1:
        return None
    gateways = _gateway_ips(route_text)
    if any(m == mac for a, m in rows if a in gateways):
        return None
    if len({a for a, m in rows if m == mac}) > MAC_MAX_IPS:
        return None
    return mac


def read_net_tables():
    """(arp table text, route table text) from /proc; empty strings when unreadable."""
    out = []
    for path in ("/proc/net/arp", "/proc/net/route"):
        try:
            with open(path, encoding="ascii", errors="replace") as f:
                out.append(f.read())
        except OSError:
            out.append("")
    return tuple(out)


# ----------------------------------------------------------------------- merge --

def canon(v) -> str:
    return json.dumps(v, sort_keys=True, separators=(",", ":"), ensure_ascii=False)


def wins(cand: dict, cur: dict) -> bool:
    """True when `cand` replaces `cur`: greater `at`, then greater canonical JSON."""
    if cand["at"] != cur["at"]:
        return cand["at"] > cur["at"]
    return canon(cand["v"]) > canon(cur["v"])


def merge_entries(current: dict, incoming: dict, now_ms: int):
    """Pure merge. Returns (new_entries, changed, clamped); `current` is not mutated."""
    new = dict(current)
    ceiling = now_ms + CLAMP_MS
    clamped = 0
    touched = []
    for k, e in incoming.items():
        at = e["at"]
        if at > ceiling:
            at = ceiling
            clamped += 1
        cand = {"v": e["v"], "at": at}
        cur = new.get(k)
        if cur is None or wins(cand, cur):
            new[k] = cand
            touched.append(k)
    cutoff = now_ms - TOMBSTONE_MS
    dropped_existing = False
    for k in [k for k, e in new.items() if e["v"] is None and e["at"] < cutoff]:
        del new[k]
        if k in current:
            dropped_existing = True
    changed = dropped_existing or any(k in new for k in touched)
    return new, changed, clamped


# ----------------------------------------------------------------------- files --

def fsync_dir(path: str) -> None:
    fd = os.open(path, os.O_RDONLY)
    try:
        os.fsync(fd)
    finally:
        os.close(fd)


def atomic_write(path: str, data: bytes) -> None:
    """tmp file in the same directory, fsync, rename over, fsync the directory."""
    d = os.path.dirname(path)
    tmp = os.path.join(d, ".%s.tmp-%d-%d" % (os.path.basename(path), os.getpid(),
                                              threading.get_ident()))
    try:
        with open(tmp, "wb") as f:
            f.write(data)
            f.flush()
            os.fsync(f.fileno())
        os.replace(tmp, path)
    except BaseException:
        try:
            os.unlink(tmp)
        except OSError:
            pass
        raise
    fsync_dir(d)


def _default_log(msg: str) -> None:
    sys.stdout.write(msg + "\n")
    sys.stdout.flush()


class SetupTracker:
    """Which setup steps each calling device has done (issue #54). Memory only, never on disk.

    One entry per device key: the time (ms) of each fact in SETUP_STEPS plus the time of the
    last write. An entry is dropped SETUP_TTL_MS after its last write; at most
    SETUP_MAX_DEVICES entries are kept, the one written longest ago goes first. A service
    restart forgets everything, on purpose. The key (MAC or IP) is never handed out.
    """

    def __init__(self, clock_ms):
        self._clock = clock_ms
        self._lock = threading.Lock()
        self._devices = {}

    def _prune(self, now: int) -> None:
        for k in [k for k, e in self._devices.items() if now - e["last"] >= SETUP_TTL_MS]:
            del self._devices[k]

    def record(self, key: str, step: str) -> None:
        with self._lock:
            now = self._clock()
            self._prune(now)
            entry = self._devices.get(key)
            if entry is None:
                while len(self._devices) >= SETUP_MAX_DEVICES:
                    del self._devices[min(self._devices, key=lambda k: self._devices[k]["last"])]
                entry = self._devices[key] = {s: None for s in SETUP_STEPS}
            entry[step] = now
            entry["last"] = now

    def status(self, key: str) -> dict:
        with self._lock:
            self._prune(self._clock())
            entry = self._devices.get(key) or {s: None for s in SETUP_STEPS}
            return {"v": VERSION, **{s: entry[s] is not None for s in SETUP_STEPS},
                    "at": {s: entry[s] for s in SETUP_STEPS}}


class Store:
    """All state, one lock. Every public method is safe to call from any thread."""

    def __init__(self, root: str, clock_ms=None, log=None, net_tables=None, web_root=None):
        if not os.path.isdir(root):
            raise FileNotFoundError("state dir missing: " + root)
        self.root = root
        self.clock_ms = clock_ms or (lambda: int(time.time() * 1000))
        self.log = log or _default_log
        self.net_tables = net_tables or read_net_tables
        self.web_root = web_root or os.environ.get("KIDSMEDIA_WEB_ROOT") or DEFAULT_WEB_ROOT
        self.setup = SetupTracker(self.clock_ms)
        self.lock = threading.Lock()
        self.profiles_path = os.path.join(root, "profiles.json")
        self.pdir = os.path.join(root, "profiles")
        self.sdir = os.path.join(root, "snapshots")
        os.makedirs(self.pdir, exist_ok=True)
        os.makedirs(self.sdir, exist_ok=True)
        os.makedirs(os.path.join(root, "archived"), exist_ok=True)
        self._snap_day = None
        self._clean_tmp()
        doc = self._load(self.profiles_path, "profiles.json", validate_profiles_doc,
                         {"version": VERSION, "profiles": [], "aliases": {}})
        self._profiles = doc["profiles"]
        self._aliases = doc.get("aliases", {})
        self.magic_path = os.path.join(root, MAGIC_FILE)
        self._magic = self._load(self.magic_path, MAGIC_FILE, validate_magic_doc,
                                 {"version": VERSION, "rev": 0, "videos": {}})
        self._states = {}
        self._floor = 0       # newest time this service has seen, from its own files
        self._behind = None   # (monotonic, floor) while the wall clock is behind the floor
        for p in self._profiles:
            self._states[p["id"]] = self._load_state(p["id"])
            self._floor = max(self._floor, self._states[p["id"]]["wall"])

    # -- loading and recovery --
    def _clean_tmp(self) -> None:
        for d in (self.root, self.pdir):
            for n in os.listdir(d):
                if n.startswith(".") and ".tmp-" in n:
                    try:
                        os.unlink(os.path.join(d, n))
                    except OSError:
                        pass

    def _read_valid(self, path, validate):
        with open(path, "rb") as f:
            raw = f.read()
        return validate(json.loads(raw.decode("utf-8"))), raw

    def _snapshot_days(self):
        try:
            return sorted((n for n in os.listdir(self.sdir) if DAY_RE.fullmatch(n)), reverse=True)
        except OSError:
            return []

    def _load(self, path, rel, validate, default):
        """Parse `path`; on a missing or corrupt file restore the newest good copy."""
        if os.path.exists(path):
            try:
                return self._read_valid(path, validate)[0]
            except (OSError, ValueError, RecursionError):
                aside = "%s.corrupt-%d" % (path, self.clock_ms() // 1000)
                try:
                    os.replace(path, aside)
                except OSError:
                    pass
                self.log("state: %s is corrupt, moved aside as %s" % (rel, os.path.basename(aside)))
        candidates = [path + ".prev"] + [os.path.join(self.sdir, d, rel) for d in self._snapshot_days()]
        for c in candidates:
            if not os.path.exists(c):
                continue
            try:
                doc, raw = self._read_valid(c, validate)
            except (OSError, ValueError, RecursionError):
                continue
            try:
                atomic_write(path, raw)
            except OSError as e:
                self.log("state: cannot restore %s: %s" % (rel, e))
            self.log("state: restored %s from %s" % (rel, os.path.relpath(c, self.root)))
            return doc
        return default

    def _load_state(self, pid: str) -> dict:
        rel = "profiles/%s.json" % pid
        doc = self._load(os.path.join(self.root, rel), rel, validate_state_doc,
                         {"version": VERSION, "rev": 0, "entries": {}})
        cutoff = self.clock_ms() - TOMBSTONE_MS
        entries = {k: e for k, e in doc["entries"].items()
                   if not (e["v"] is None and e["at"] < cutoff)}
        return {"rev": doc["rev"], "wall": doc.get("wall", 0), "entries": entries}

    def _now(self) -> int:
        """Server time in ms for clamping and tombstone expiry, never behind the last write.

        The Pi has no battery clock and no NTP on its own hotspot, so after a power
        cut the wall clock can sit behind the last write. Clamping against it would
        make new writes lose to older entries. While the wall clock is behind the
        newest time recorded in the state files, time runs on from that floor by
        the monotonic clock instead. Clients cannot move the floor: it only ever
        holds this service's own earlier readings of the clock.
        """
        wall = self.clock_ms()
        if wall >= self._floor:
            self._behind = None
            return wall
        mono = time.monotonic()
        if self._behind is None:
            self._behind = (mono, self._floor)
        return self._behind[1] + int((mono - self._behind[0]) * 1000)

    # -- writing --
    def _snapshot_if_new_day(self) -> None:
        day = time.strftime("%Y-%m-%d", time.gmtime(self.clock_ms() / 1000))
        if day == self._snap_day:
            return
        dest = os.path.join(self.sdir, day)
        if not os.path.isdir(dest):
            tmp = os.path.join(self.sdir, ".tmp-" + day)
            shutil.rmtree(tmp, ignore_errors=True)
            os.makedirs(os.path.join(tmp, "profiles"))
            names = sorted(n for n in os.listdir(self.pdir)
                           if n.endswith(".json") and not n.startswith("."))
            for rel in ["profiles.json", MAGIC_FILE] + ["profiles/" + n for n in names]:
                src = os.path.join(self.root, rel)
                if os.path.isfile(src):
                    with open(src, "rb") as f:
                        atomic_write(os.path.join(tmp, rel), f.read())
            os.replace(tmp, dest)
            fsync_dir(self.sdir)
            for old in self._snapshot_days()[SNAPSHOT_KEEP:]:
                shutil.rmtree(os.path.join(self.sdir, old), ignore_errors=True)
        self._snap_day = day

    def _commit(self, path: str, data: bytes) -> None:
        """Daily snapshot (first write of a UTC day), rotate .prev, atomic write."""
        try:
            self._snapshot_if_new_day()
        except OSError as e:
            self.log("state: snapshot failed: %s" % e)
        if os.path.exists(path):
            try:
                with open(path, "rb") as f:
                    old = f.read()
                json.loads(old.decode("utf-8"))
                atomic_write(path + ".prev", old)
            except (OSError, ValueError, RecursionError) as e:
                self.log("state: not rotating .prev for %s: %s" % (os.path.basename(path), e))
        atomic_write(path, data)

    @staticmethod
    def _dump(doc) -> bytes:
        return json.dumps(doc, sort_keys=True, separators=(",", ":")).encode("ascii")

    # -- profiles, aliases and the archive --
    @staticmethod
    def _follow(pid, profiles, aliases):
        """The live profile id that `pid` stands for (itself, or via adopt aliases), else None."""
        live = {p["id"] for p in profiles}
        for _ in range(5):
            if pid in live:
                return pid
            pid = aliases.get(pid)
            if pid is None:
                return None
        return None

    def _last_activity(self, p) -> int:
        st = self._states.get(p["id"])
        return max(p.get("created", 0), p.get("seen", 0), (st["wall"] // 1000) if st else 0)

    def _archive_files(self, p, now_s) -> None:
        """Copy a profile's record and state into archived/. Nothing is ever deleted."""
        adir = os.path.join(self.root, "archived")
        base = p["id"]
        if os.path.exists(os.path.join(adir, base + ".profile.json")):
            base = "%s.%d" % (p["id"], now_s)
        atomic_write(os.path.join(adir, base + ".profile.json"), self._dump(p))
        src = os.path.join(self.pdir, p["id"] + ".json")
        if os.path.isfile(src):
            with open(src, "rb") as f:
                atomic_write(os.path.join(adir, base + ".json"), f.read())

    def _save_profiles(self, profiles, aliases, archived=()) -> None:
        """Commit profiles.json, then drop the live copies of archived profiles."""
        self._commit(self.profiles_path,
                     self._dump({"version": VERSION, "profiles": profiles, "aliases": aliases}))
        self._profiles = profiles
        self._aliases = aliases
        for pid in archived:
            self._states.pop(pid, None)
            for suffix in ("", ".prev"):
                try:
                    os.unlink(os.path.join(self.pdir, pid + ".json" + suffix))
                except OSError:
                    pass

    def _make_room(self, profiles, archived, now_s) -> None:
        """At the cap, archive the device profile with the oldest activity (never a shared one)."""
        while len(profiles) >= MAX_PROFILES:
            devices = [p for p in profiles if p.get("kind") == "device"]
            if not devices:
                raise ApiError(409, "profile limit reached (%d)" % MAX_PROFILES)
            oldest = min(devices, key=lambda p: (self._last_activity(p), p["id"]))
            self._archive_files(oldest, now_s)
            profiles.remove(oldest)
            archived.append(oldest["id"])
            self.log("state: archived device profile %s (profile cap)" % oldest["id"])

    @staticmethod
    def _unique_name(base, profiles) -> str:
        taken = {p["name"].lower() for p in profiles}
        name, n = base, 1
        while name.lower() in taken:
            n += 1
            name = "%s %d" % (base, n)
        return name

    @staticmethod
    def _learn(p, fp, mac, now_s) -> bool:
        """Record a fingerprint and a MAC on a device profile; True when the record changed."""
        changed = False
        fps = p.setdefault("fps", [])
        if fp not in fps:
            fps.append(fp)
            del fps[:-MAX_FPS]                       # drop the oldest
            changed = True
        if mac:
            macs = p.setdefault("macs", {})
            if mac not in macs or now_s - macs[mac] >= SEEN_REFRESH_S:
                macs[mac] = now_s
                changed = True
            while len(macs) > MAX_MACS:              # drop the oldest
                del macs[min(macs, key=lambda m: (macs[m], m))]
        if now_s - p.get("seen", 0) >= SEEN_REFRESH_S:
            p["seen"] = now_s
            changed = True
        return changed

    # -- operations --
    def health(self) -> dict:
        with self.lock:
            return {"ok": True, "version": VERSION, "profiles": len(self._profiles)}

    def list_profiles(self) -> dict:
        with self.lock:
            return {"profiles": [public_profile(p) for p in self._profiles]}

    def put_profile(self, pid: str, body) -> dict:
        validate_profile_id(pid)
        fields = validate_profile_body(body)
        with self.lock:
            now_s = self._now() // 1000
            profiles = copy.deepcopy(self._profiles)
            archived = []
            for i, p in enumerate(profiles):
                if p["id"] == pid:
                    record = dict(p, **fields)
                    if record == p:
                        return public_profile(p)
                    profiles[i] = record
                    break
            else:
                if pid in self._aliases:
                    raise ApiError(409, "that id is an alias of an adopted profile")
                self._make_room(profiles, archived, now_s)
                record = dict(id=pid, kind="shared", created=now_s, **fields)
                profiles.append(record)
            self._save_profiles(profiles, dict(self._aliases), archived)
            self._states.setdefault(pid, {"rev": 0, "wall": 0, "entries": {}})
            return public_profile(record)

    # -- shared magic-mode presets: one list of { t, preset } per video, any profile may replace it --
    def get_presets(self, video) -> dict:
        validate_video(video)
        with self.lock:
            return {"video": video, "keyframes": list(self._magic["videos"].get(video, []))}

    def put_presets(self, video, body) -> dict:
        """Replace the whole list for `video` (last write wins, no merge). An empty list removes the video."""
        validate_video(video)
        # Round-trip through the stored form (members sorted by name), so a reply before a restart
        # is byte-identical to a reply after it.
        keyframes = json.loads(self._dump(validate_magic_body(body)))
        with self.lock:
            videos = self._magic["videos"]
            if canon(keyframes) != canon(videos.get(video, [])):   # canon, not ==: 1 == true in Python
                if keyframes and video not in videos and len(videos) >= MAX_MAGIC_VIDEOS:
                    raise ApiError(409, "preset store is full (%d videos)" % MAX_MAGIC_VIDEOS)
                new = dict(videos)
                if keyframes:
                    new[video] = keyframes
                else:
                    del new[video]
                doc = {"version": VERSION, "rev": self._magic["rev"] + 1, "videos": new}
                data = self._dump(doc)
                if len(data) > MAX_MAGIC_BYTES:
                    raise ApiError(409, "preset store is full (%d bytes)" % MAX_MAGIC_BYTES)
                self._commit(self.magic_path, data)
                self._magic = doc
            return {"video": video, "keyframes": list(keyframes)}

    # -- setup progress (memory only, see SetupTracker) --
    def _setup_key(self, ip) -> str:
        """The calling device, resolved as whoami does: MAC for a directly attached client, else the IP."""
        arp_text, route_text = self.net_tables()
        mac = mac_for_ip(ip, arp_text, route_text)
        return "mac:" + mac if mac else "ip:" + ip if ip else "local"

    def _setup_record(self, ip, step: str) -> None:
        self.setup.record(self._setup_key(ip), step)
        self.log("setup: %s recorded" % step)

    def setup_status(self, ip) -> dict:
        return self.setup.status(self._setup_key(ip))

    def setup_seen(self, ip, step, secure: bool) -> dict:
        """?step=shortcut or ?step=trust. Trust counts only when the request came in over https."""
        fact = SETUP_SEEN_STEPS.get(step)
        if fact is None:
            raise ValidationError("step must be shortcut or trust")
        recorded = fact != "trusted" or secure
        if recorded:
            self._setup_record(ip, fact)
        return {"v": VERSION, "recorded": recorded}

    def setup_file(self, ip, kind: str, record: bool):
        """(content type, bytes) of a CA file from <web root>/ca/; `profile` also records the download."""
        name, ctype = SETUP_FILES[kind]
        try:
            with open(os.path.join(self.web_root, "ca", name), "rb") as f:
                data = f.read(SETUP_MAX_FILE + 1)
        except OSError:
            raise ApiError(404, "not found") from None
        if len(data) > SETUP_MAX_FILE:
            raise ApiError(404, "not found")
        if record and kind == "profile":
            self._setup_record(ip, "profile")
        return ctype, data

    def whoami(self, fp: str, ip=None) -> dict:
        """Which profile is this device? MAC first, then fingerprint, else a new device profile."""
        validate_fp(fp)
        digest = hashlib.sha256(fp.encode("ascii")).hexdigest()
        fp_hash = digest[:16]
        arp_text, route_text = self.net_tables()
        mac = mac_for_ip(ip, arp_text, route_text)
        visible = live_macs(arp_text)
        with self.lock:
            now_s = self._now() // 1000
            profiles = copy.deepcopy(self._profiles)
            aliases = dict(self._aliases)
            archived = []
            found = via = None
            if mac:
                found = next((p for p in profiles if mac in p.get("macs", {})), None)
                via = "mac"
            if found is None:
                cands = [p for p in profiles if p.get("fp_hash") == fp_hash or fp in p.get("fps", [])]
                target = self._follow("d-" + digest[:10], profiles, aliases)  # an adopted fingerprint
                cands += [p for p in profiles if p["id"] == target and p not in cands]
                for p in cands:
                    # A profile whose device is visible on this network under another MAC belongs
                    # to a different device (a twin); the same device cannot be here twice.
                    if mac and (set(p.get("macs", {})) & (visible - {mac})):
                        continue
                    found, via = p, "fp"
                    break
            changed = False
            for p in [p for p in profiles if p.get("kind") == "device" and p is not found
                      and self._last_activity(p) < now_s - IDLE_DAYS * 86400]:
                self._archive_files(p, now_s)       # lazy 400-day archive, never the caller
                profiles.remove(p)
                archived.append(p["id"])
                changed = True
                self.log("state: archived device profile %s (idle %d days)" % (p["id"], IDLE_DAYS))
            created = found is None
            if created:
                self._make_room(profiles, archived, now_s)
                taken = {p["id"] for p in profiles}
                pid, n = "d-" + digest[:10], 0
                while pid in taken:                 # a twin: same fingerprint, so mix in its MAC
                    n += 1
                    pid = "d-" + hashlib.sha256(("%s|%s|%d" % (fp, mac or "", n)).encode("ascii")).hexdigest()[:10]
                aliases.pop(pid, None)
                base = DEVICE_KINDS.get((re.match(r"[A-Za-z]+", fp) or [""])[0].lower(), "Device")
                look = hashlib.sha256(pid.encode("ascii")).digest()
                found = {"id": pid, "name": self._unique_name(base, profiles),
                         "emoji": DEVICE_EMOJI[look[0] % len(DEVICE_EMOJI)],
                         "color": DEVICE_COLORS[look[1] % len(DEVICE_COLORS)],
                         "kind": "device", "fp_hash": fp_hash, "created": now_s}
                profiles.append(found)
                via = "new"
            if found.get("kind") == "device":
                changed = self._learn(found, fp, mac, now_s) or changed or created
            if changed or archived:
                self._save_profiles(profiles, aliases, archived)
                self._states.setdefault(found["id"], {"rev": 0, "wall": 0, "entries": {}})
            return {"profile": public_profile(found), "created": created, "via": via}

    def _state_of(self, pid: str):
        validate_profile_id(pid)
        rid = self._follow(pid, self._profiles, self._aliases)
        st = self._states.get(rid) if rid else None
        if st is None:
            raise ApiError(404, "unknown profile")
        return rid, st

    def get_state(self, pid: str) -> dict:
        with self.lock:
            _, st = self._state_of(pid)
            return {"rev": st["rev"], "entries": dict(st["entries"])}

    def _write_state(self, pid, st, new, now) -> dict:
        doc = {"rev": st["rev"] + 1, "wall": now, "entries": new}
        self._commit(os.path.join(self.pdir, pid + ".json"), self._dump({"version": VERSION, **doc}))
        self._states[pid] = doc
        self._floor = max(self._floor, now)
        return doc

    def merge(self, pid: str, body) -> dict:
        incoming = validate_merge_body(body)
        with self.lock:
            pid, st = self._state_of(pid)
            now = self._now()
            new, changed, clamped = merge_entries(st["entries"], incoming, now)
            if len(new) > MAX_ENTRIES:
                raise ApiError(409, "profile entry limit reached (%d)" % MAX_ENTRIES)
            if changed:
                st = self._write_state(pid, st, new, now)
            return {"rev": st["rev"], "entries": dict(st["entries"]), "clamped": clamped}

    def adopt(self, to: str, body) -> dict:
        """Merge profile `from` into `to`, alias `from` to `to`, archive `from` (adult tool)."""
        validate_profile_id(to)
        if not isinstance(body, dict) or set(body) != {"from"}:
            raise ValidationError("body must be an object with exactly from")
        frm = validate_profile_id(body["from"])
        with self.lock:
            to_id, st_to = self._state_of(to)
            from_id, st_from = self._state_of(frm)
            if to_id == from_id:
                raise ValidationError("a profile cannot adopt itself")
            now = self._now()
            now_s = now // 1000
            new, changed, clamped = merge_entries(st_to["entries"], st_from["entries"], now)
            if len(new) > MAX_ENTRIES:
                raise ApiError(409, "profile entry limit reached (%d)" % MAX_ENTRIES)
            if changed:
                st_to = self._write_state(to_id, st_to, new, now)
            profiles = copy.deepcopy(self._profiles)
            gone = next(p for p in profiles if p["id"] == from_id)
            self._archive_files(gone, now_s)
            profiles.remove(gone)
            aliases = {k: (to_id if v == from_id else v) for k, v in self._aliases.items()}
            aliases[from_id] = to_id
            self._save_profiles(profiles, aliases, [from_id])
            self.log("state: adopted %s into %s" % (from_id, to_id))
            return {"rev": st_to["rev"], "entries": dict(st_to["entries"]), "clamped": clamped}


# ------------------------------------------------------ Apple TV hand-off (#105) --
#
# The player can hand a film to an Apple TV: the box tells Infuse on that Apple TV to play the file straight
# from nginx (/media/), over the Companion protocol. The protocol work lives in tools/atv_bridge.py, which
# runs under a separate venv (pyatv is not standard library) as a short subprocess, niced and killed on a
# deadline, because the same Pi streams the film to the iPad at the same time. This section is the guard
# around it: it validates everything, builds the URL itself, and passes on no client-supplied URL, app
# or scheme. Contract and security note: docs/apple-tv.md.

ATV_CACHE_S = 120                 # a scan is fresh for this long; an older one is refreshed in the background
ATV_REFRESH_MIN_S = 20            # ?refresh=1 within this long of a finished scan just returns the cache: the page asks on every
                                  # press of the button. A scan used to cost 20 s of the one CPU that is also streaming the film; the
                                  # scan without pyatv (#106) costs about 4 s, but this is part of the contract in docs/apple-tv.md
ATV_SCAN_TIMEOUT_S = 40           # hard limit on one scan subprocess. A scan takes about 4 s (#106); the limit is for the fallback to the
                                  # pyatv scan, which imports pyatv first (measured on the Zero W: 10 to 14 s warm, 13 to 19 s cold)
ATV_PLAY_TIMEOUT_S = 45           # hard limit on one launch subprocess (the full-import path is the worst case); nginx waits 60 s for /state/v1/atv/
ATV_WARM_READY_S = 30             # a warm launcher that has not said ready by now is killed; its import takes 11 s (15 to 17 s measured under load)
ATV_STDERR_KEEP = 4096            # how much of the end of a play's stderr is read for the phase line (#108)
ATV_MAX_DEVICES = 16
ATV_MAX_PATH = 1024
ATV_MAX_POSITION = 10_000_000.0   # seconds (about 115 days): a runaway number is clamped, not refused
ATV_PLAY_EXTS = (".mp4", ".m4v")
ATV_DEFAULT_PYTHON = "/opt/kidsmedia-atv/venv/bin/python"   # outside /opt/kidsmedia: deploy.sh rsyncs that with --delete
ATV_DEFAULT_STORAGE = "/srv/state/pyatv.conf"               # pairing credentials, mode 600, never read by this file
ATV_DEFAULT_MEDIA_ROOT = "/srv/media"                       # what nginx serves at /media/ (alias in the site file)
ATV_ID_RE = re.compile(r"[A-Za-z0-9][A-Za-z0-9:._-]{3,63}")
ATV_PHASES = ("import", "find", "connect", "apps", "wake", "launch")   # the bridge's phase names, in the order a play runs them (#108)
ATV_ENV = {"PATH": "/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin", "LANG": "C.UTF-8", "PYTHONUNBUFFERED": "1"}
ATV_MESSAGES = {
    "bad_request": "That request is not valid.",
    "not_found": "That Apple TV or that film was not found. Refresh the list and try again.",
    "not_paired": "This Apple TV is not set up yet. A grown-up needs to pair it (see docs/apple-tv.md).",
    "unreachable": "The box cannot reach that Apple TV. Check that it is on and on the same network.",
    "infuse_missing": "Infuse is not installed on that Apple TV.",
    "busy": "Another film is being sent to an Apple TV right now. Try again in a moment.",
    "timeout": "The Apple TV did not answer in time. Try again.",
}


class AtvRefusal(Exception):
    """A play request the service refuses; `code` is one of the contract's error codes."""

    def __init__(self, code: str, message: str | None = None):
        super().__init__(code)
        self.code = code
        self.message = message or ATV_MESSAGES[code]


def atv_media_file(media_root: str, path) -> str:
    """The clean relative path of one playable film under media_root, or AtvRefusal.

    Refuses anything that is not already a plain relative path (no empty, '.', '..' or dot-prefixed
    segment, no backslash or control character), that does not end in .mp4 or .m4v, or whose real
    location (symlinks resolved) is not a file inside media_root."""
    if not isinstance(path, str) or not path or len(path) > ATV_MAX_PATH:
        raise AtvRefusal("bad_request", "path must be a text value of 1 to %d characters" % ATV_MAX_PATH)
    try:
        path.encode("utf-8")
    except UnicodeEncodeError:
        raise AtvRefusal("bad_request", "path is not valid text") from None
    if path.startswith("/") or path != posixpath.normpath(path) or \
            any(ord(c) < 32 or ord(c) == 127 or c == "\\" for c in path):
        raise AtvRefusal("bad_request", "path must be a normal relative path")
    if any(seg in ("", ".", "..") or seg.startswith(".") for seg in path.split("/")):
        raise AtvRefusal("bad_request", "path must be a normal relative path")
    if posixpath.splitext(path)[1].lower() not in ATV_PLAY_EXTS:
        raise AtvRefusal("bad_request", "only .mp4 and .m4v files can be sent to an Apple TV")
    root = os.path.realpath(media_root)
    try:
        real = os.path.realpath(os.path.join(root, path))
    except (OSError, ValueError):
        raise AtvRefusal("bad_request", "path cannot be resolved") from None
    try:
        inside = os.path.commonpath([root, real]) == root and real != root
    except ValueError:
        inside = False
    if not inside:
        raise AtvRefusal("bad_request", "path leaves the media folder")
    rel_real = os.path.relpath(real, root)
    if any(seg.startswith(".") for seg in rel_real.split(os.sep)) or \
            posixpath.splitext(real)[1].lower() not in ATV_PLAY_EXTS:
        raise AtvRefusal("bad_request", "path leaves the media folder")
    if not os.path.isfile(real):
        raise AtvRefusal("not_found", "That film is not on the box.")
    return path


def atv_media_url(host: str, rel_path: str, cache_bust: int | None = None) -> str:
    """http://<host>/media/<each segment percent-encoded like web/lib.js mediaPath>; host is a dotted IPv4."""
    url = "http://%s/media/%s" % (host, "/".join(quote(seg, safe="") for seg in rel_path.split("/")))
    return url if cache_bust is None else "%s?t=%d" % (url, cache_bust)


def atv_route_src(addr: str) -> str | None:
    """The box's own IPv4 address on the route to addr (`ip route get`), or None."""
    try:
        ipaddress.IPv4Address(addr)
        out = subprocess.run(["ip", "-4", "route", "get", addr], stdin=subprocess.DEVNULL, capture_output=True,
                             text=True, timeout=3, close_fds=True, env=ATV_ENV, shell=False).stdout
    except (ValueError, OSError, subprocess.SubprocessError):
        return None
    m = re.search(r"\bsrc (\d{1,3}(?:\.\d{1,3}){3})\b", out)
    try:
        src = ipaddress.IPv4Address(m.group(1)) if m else None
    except ValueError:
        return None
    return None if src is None or src.is_loopback or src.is_unspecified else str(src)


class AtvCancelled(Exception):
    """A scan was stopped because a play request needs the one CPU."""


def atv_run_bridge(argv: list, timeout: float, cancel: threading.Event | None = None, stderr: bool = False):
    """Run one bridge process; (exit code, stdout bytes, the end of stderr bytes). Kills its whole process group on timeout or cancel.

    stderr is kept only when asked for (a play: the bridge's one line of phase times, #108); a scan's stderr is dropped.
    close_fds keeps the play lock and the listening socket out of the child, so a long-lived child can
    never hold either (the lock bug in home-control docs/thx-clip.md)."""
    p = subprocess.Popen(argv, stdin=subprocess.DEVNULL, stdout=subprocess.PIPE,
                         stderr=subprocess.PIPE if stderr else subprocess.DEVNULL,
                         close_fds=True, start_new_session=True, env=ATV_ENV, shell=False)
    deadline = time.monotonic() + timeout
    try:
        while True:
            left = deadline - time.monotonic()
            if left <= 0:
                raise subprocess.TimeoutExpired(argv, timeout)
            try:
                out, err = p.communicate(timeout=min(0.5, left))
                break
            except subprocess.TimeoutExpired:
                if cancel is not None and cancel.is_set():
                    raise AtvCancelled() from None
    except (subprocess.TimeoutExpired, AtvCancelled):
        try:
            os.killpg(p.pid, signal.SIGKILL)
        except OSError:
            p.kill()
        p.communicate()
        raise
    return p.returncode, out[:65536], (err or b"")[-ATV_STDERR_KEEP:]


def atv_phases(err: bytes) -> tuple:
    """The bridge's phase line from the end of its stderr: ({phase: seconds}, warm launcher used). Only the six known phase names
    with plain numbers get through, so nothing else the child printed can reach the log."""
    for raw in reversed(err.decode("utf-8", "replace").splitlines()):
        try:
            doc = json.loads(raw)
        except ValueError:
            continue
        if not isinstance(doc, dict) or not isinstance(doc.get("phases"), dict):
            continue
        phases = {k: float(v) for k in ATV_PHASES if isinstance((v := doc["phases"].get(k)), (int, float))
                  and not isinstance(v, bool) and math.isfinite(v) and 0 <= v < 1000}
        return phases, doc.get("warm") is True
    return {}, False


def atv_phase_text(phases: dict, warm: bool = False) -> str:
    """'import 10.9, find 4.6, connect 2.1' (the phases that ran), plus ', warm' when the library was loaded ahead of the request."""
    parts = ["%s %.1f" % (k, phases[k]) for k in ATV_PHASES if k in phases]
    return ", ".join(parts + (["warm"] if warm and parts else []))


class AtvWarmUnavailable(Exception):
    """The warm launcher could not take the play request (it was not ready, had died, or its input was closed): nothing was sent."""


class AtvWarm:
    """One warm bridge process (issue #108): `atv_bridge.py warm`, started while the Apple TV list is open.

    It imports the Companion-only library, says ready, and waits for blank lines (keepalives) or for the one play request; see the
    warm launcher section of tools/atv_bridge.py. Its stdin, stdout and stderr are pipes read by two small threads, so a child that
    prints a lot or hangs can never block the service. close_fds and a session of its own, as for every bridge process: the child
    holds neither the play lock nor the listening socket. Every method is safe to call from any thread."""

    def __init__(self, argv: list, clock=time.monotonic, popen=subprocess.Popen):
        self.clock = clock
        self.started = clock()
        self.import_s: float | None = None     # what the child says its import took
        self._cv = threading.Condition()
        self._ready = False
        self._done = False
        self._out: list = []
        self._err = bytearray()
        self._write = threading.Lock()
        self.proc = popen(argv, stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.PIPE, close_fds=True,
                          start_new_session=True, env=ATV_ENV, shell=False)
        self._readers = [threading.Thread(target=self._read_out, name="atv-warm-out", daemon=True),
                         threading.Thread(target=self._read_err, name="atv-warm-err", daemon=True)]
        for t in self._readers:
            t.start()

    def _read_out(self) -> None:
        try:
            first = True
            for raw in iter(lambda: self.proc.stdout.readline(65537), b""):
                if first:
                    first = False
                    try:
                        doc = json.loads(raw)
                    except ValueError:
                        doc = None
                    if isinstance(doc, dict) and doc.get("ready") is True:
                        imp = doc.get("import")
                        with self._cv:
                            self._ready = True
                            self.import_s = float(imp) if isinstance(imp, (int, float)) and not isinstance(imp, bool) \
                                and math.isfinite(imp) and 0 <= imp < 1000 else None
                            self._cv.notify_all()
                        continue
                if len(self._out) < 16:
                    self._out.append(raw)
        except (OSError, ValueError):
            pass
        try:
            self.proc.wait()
        except Exception:   # noqa: BLE001 - the reader must always end by saying it is done
            pass
        with self._cv:
            self._done = True
            self._cv.notify_all()

    def _read_err(self) -> None:
        try:
            for chunk in iter(lambda: self.proc.stderr.read(4096), b""):
                self._err += chunk
                del self._err[:-ATV_STDERR_KEEP]
        except (OSError, ValueError):
            pass

    def alive(self) -> bool:
        return self.proc.poll() is None

    def is_ready(self) -> bool:
        with self._cv:
            return self._ready and not self._done

    def wait_ready(self, timeout: float) -> bool:
        """True once the child has said ready; False at the deadline or when it ended first."""
        with self._cv:
            self._cv.wait_for(lambda: self._ready or self._done, timeout)
            return self._ready and not self._done

    def wait_exit(self) -> None:
        with self._cv:
            self._cv.wait_for(lambda: self._done)

    def keepalive(self) -> bool:
        """A blank line: the list was asked for again, so the child's idle limit starts over. False if the child cannot be reached."""
        try:
            with self._write:
                self.proc.stdin.write(b"\n")
                self.proc.stdin.flush()
            return True
        except (OSError, ValueError):
            return False

    def play(self, request: dict, timeout: float) -> tuple:
        """Send the one request and wait for the answer: (exit code, stdout bytes, stderr bytes). AtvWarmUnavailable when the child
        could not take it (nothing was sent); subprocess.TimeoutExpired, after killing it, when it does not answer in time."""
        if not self.is_ready():
            raise AtvWarmUnavailable()
        try:
            with self._write:
                self.proc.stdin.write((json.dumps(request, separators=(",", ":")) + "\n").encode("utf-8"))
                self.proc.stdin.flush()
                self.proc.stdin.close()
        except (OSError, ValueError):
            raise AtvWarmUnavailable() from None
        with self._cv:
            finished = self._cv.wait_for(lambda: self._done, timeout)
        if not finished:
            self.kill()
            raise subprocess.TimeoutExpired("warm launcher", timeout)
        for t in self._readers:
            t.join(2)
        return self.proc.returncode, b"".join(self._out)[:65536], bytes(self._err)

    def kill(self) -> None:
        """End the child and everything it started, and reap it."""
        try:
            os.killpg(self.proc.pid, signal.SIGKILL)
        except OSError:
            try:
                self.proc.kill()
            except OSError:
                pass
        for stream in (self.proc.stdin, self.proc.stdout, self.proc.stderr):
            try:
                stream.close()
            except (OSError, ValueError):
                pass
        try:
            self.proc.wait(5)
        except (OSError, subprocess.SubprocessError):
            pass


def _atv_text(s, limit: int) -> str:
    return "".join(ch for ch in str(s) if ch.isprintable())[:limit].strip()


def atv_clean_devices(raw) -> list:
    """The bridge's scan output as the contract's device list; anything malformed is dropped."""
    out = []
    for d in raw if isinstance(raw, list) else []:
        if not isinstance(d, dict) or len(out) >= ATV_MAX_DEVICES:
            continue
        did, addr = d.get("id"), d.get("address")
        try:
            ipaddress.IPv4Address(addr)
        except ValueError:
            continue
        if not isinstance(did, str) or not ATV_ID_RE.fullmatch(did):
            continue
        ready = d.get("ready") is True
        out.append({"id": did, "name": _atv_text(d.get("name", ""), 80) or "Apple TV",
                    "model": _atv_text(d.get("model", ""), 40) or "Apple TV", "address": addr,
                    "ready": ready, "reason": None if ready else "not_paired"})
    return out


class AtvHub:
    """The scan cache and the play guard. Every method is safe to call from any thread.

    runner(argv, timeout, cancel=None, stderr=False) -> (exit code, stdout bytes[, stderr bytes]) and route_src(addr) -> box address are
    injectable so the tests use a stub in place of pyatv and open no network. A play request cancels a scan
    in flight: one Zero W core cannot import pyatv twice at once and still answer in time."""

    def __init__(self, media_root=ATV_DEFAULT_MEDIA_ROOT, python=ATV_DEFAULT_PYTHON, bridge=None,
                 storage=ATV_DEFAULT_STORAGE, lock_path=None, runner=None, route_src=None, clock=time.monotonic,
                 wall=time.time, log=None, cache_bust=False, warm=True, warm_factory=None, warm_ready_s=ATV_WARM_READY_S):
        self.media_root = media_root
        self.python = python
        self.bridge = bridge or os.path.join(os.path.dirname(os.path.abspath(__file__)), "atv_bridge.py")
        self.storage = storage
        self.lock_path = lock_path or os.path.join(tempfile.gettempdir(), "kidsmedia-atv.lock")
        self.runner = runner or atv_run_bridge
        self.route_src = route_src or atv_route_src
        self.clock = clock
        self.wall = wall
        self.log = log or _default_log
        self.cache_bust = cache_bust
        self._cv = threading.Condition()
        self._devices: list = []
        self._scanned_at: float | None = None   # wall time of the last scan that worked
        self._attempt: float | None = None      # monotonic time of the last scan that started
        self._scanning = False
        self._finished: float | None = None     # monotonic time the last good scan ended
        self._cancel_scan = threading.Event()
        self.warm_enabled = warm                # issue #108: the warm launcher, started while the list is open
        self.warm_factory = warm_factory or AtvWarm
        self.warm_ready_s = warm_ready_s
        self._warm = None                       # the one warm launcher, or None
        self._warm_starting = False             # a thread is starting one
        self._playing = False                   # a play holds the lock: no launcher starts meanwhile
        self._closed = False

    def _argv(self, *args) -> list:
        return ["nice", "-n", "19", self.python, "-I", self.bridge, *args]

    # --- the list ---

    def devices(self, refresh: bool = False) -> dict:
        """The cached scan, at once. Starts one background scan when asked to, or when the cache is empty or stale."""
        with self._cv:
            now = self.clock()
            if refresh and self._finished is not None and now - self._finished < ATV_REFRESH_MIN_S:
                refresh = False
            stale = self._attempt is None or now - self._attempt >= ATV_CACHE_S
            if (refresh or stale) and not self._scanning:
                self._scanning = True
                self._attempt = now
                threading.Thread(target=self._scan, name="atv-scan", daemon=True).start()
            self._warm_touch()
            at = None if self._scanned_at is None else time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime(self._scanned_at))
            return {"ok": True, "scanning": self._scanning, "scanned_at": at, "devices": [dict(d) for d in self._devices]}

    def wait_idle(self, timeout: float = 10.0) -> bool:
        """Block until no scan runs and no warm launcher is being started (tests, and nothing else)."""
        with self._cv:
            return self._cv.wait_for(lambda: not self._scanning and not self._warm_starting, timeout)

    # --- the warm launcher (#108) ---
    # The page asks for the list while the popup is open. That is the moment to import the library (11 s or more on the Zero W), so
    # the tap finds it loaded. One child at most; each list request is a keepalive to it, and it leaves by itself 45 s after the
    # last one. A play takes it, or kills it when it is not ready yet (the ordinary path needs the one core to itself). It never
    # touches an Apple TV before a play request arrives. No child starts while a play runs, when the helper or the pairing file is
    # missing (nothing could be played), or after close().

    def _warm_touch(self) -> None:
        """Called on every list request, with the lock held: keep the launcher alive, or start one."""
        if not self.warm_enabled or self._playing or self._closed:
            return
        child = self._warm
        if child is not None:
            if child.alive() and child.keepalive():
                return
            self._warm = None
            threading.Thread(target=child.kill, name="atv-warm-kill", daemon=True).start()
        if self._warm_starting or not os.path.exists(self.python) or not os.path.exists(self.storage):
            return
        self._warm_starting = True
        threading.Thread(target=self._warm_start, name="atv-warm", daemon=True).start()

    def _warm_start(self) -> None:
        child = None
        try:
            child = self.warm_factory(self._argv("warm"))
        except (OSError, subprocess.SubprocessError) as e:
            self.log("atv: warm launcher could not start: %s" % type(e).__name__)
        except Exception:   # a thread must never die silently with the flag set
            self.log("atv: internal error starting the warm launcher:\n" + traceback.format_exc())
        with self._cv:
            self._warm_starting = False
            keep = child is not None and not self._playing and not self._closed and self._warm is None
            if keep:
                self._warm = child
            self._cv.notify_all()
        if child is None:
            return
        if not keep:
            child.kill()
            return
        started = self.clock()
        if not child.wait_ready(self.warm_ready_s):
            with self._cv:
                mine = self._warm is child
                if mine:
                    self._warm = None
            if mine:
                self.log("atv: warm launcher not ready after %d s, killed" % self.warm_ready_s)
            child.kill()
            return
        self.log("atv: warm launcher ready in %.1f s" % max(self.clock() - started, 0.0))
        child.wait_exit()
        with self._cv:
            mine = self._warm is child
            if mine:
                self._warm = None
        if mine:
            self.log("atv: warm launcher left unused")
        child.kill()

    def _take_warm(self):
        """For a play, with the lock held: stop new launchers, and hand back the warm one if it is ready and alive. A launcher that is
        still importing, or has died, is ended: the ordinary path needs the core to itself."""
        with self._cv:
            self._playing = True
            child, self._warm = self._warm, None
        if child is None:
            return None
        if child.is_ready() and child.alive():
            return child
        child.kill()
        return None

    def close(self) -> None:
        """The service is stopping: end the warm launcher and start no other."""
        with self._cv:
            self._closed = True
            child, self._warm = self._warm, None
        if child is not None:
            child.kill()

    def _scan(self) -> None:
        found = None
        self._cancel_scan.clear()
        try:
            if not os.path.exists(self.python):
                raise OSError("the Apple TV helper is not installed (%s)" % self.python)
            rc, out, *_ = self.runner(self._argv("scan", "--json", "--storage", self.storage), ATV_SCAN_TIMEOUT_S,
                                      cancel=self._cancel_scan)
            doc = json.loads(out.decode("utf-8", "replace")) if rc == 0 else None
            if isinstance(doc, dict) and doc.get("ok") is True:
                found = atv_clean_devices(doc.get("devices"))
            else:
                self.log("atv: scan failed (exit %s)" % rc)
        except subprocess.TimeoutExpired:
            self.log("atv: scan killed after %d s" % ATV_SCAN_TIMEOUT_S)
        except AtvCancelled:
            self.log("atv: scan stopped for a play request")
        except (OSError, ValueError, subprocess.SubprocessError) as e:
            self.log("atv: scan could not run: %s" % type(e).__name__)
        except Exception:   # a thread must never die silently with the flag set
            self.log("atv: internal error in scan:\n" + traceback.format_exc())
        with self._cv:
            if found is not None:
                self._devices = found
                self._scanned_at = self.wall()
                self._finished = self.clock()
                self.log("atv: scan found %d (%d ready)" % (len(found), sum(1 for d in found if d["ready"])))
            self._scanning = False
            self._cv.notify_all()

    # --- play ---

    @staticmethod
    def _position(v) -> float:
        if isinstance(v, bool) or not isinstance(v, (int, float)) or not math.isfinite(v):
            raise AtvRefusal("bad_request", "position must be a finite number of seconds")
        v = float(v)
        return min(v, ATV_MAX_POSITION) if v > 0 else 0.0     # also turns -0.0 into 0.0

    def play(self, body) -> tuple:
        """(HTTP status, JSON body). A refusal is HTTP 200 with ok false and the contract's code, except bad_request (400)."""
        try:
            return 200, self._play(body)
        except AtvRefusal as r:
            return (400 if r.code == "bad_request" else 200), {"ok": False, "error": r.code, "message": r.message}

    def _play(self, body) -> dict:
        if not isinstance(body, dict) or not {"id", "path"} <= set(body) or set(body) - {"id", "path", "position"}:
            raise AtvRefusal("bad_request", "body must be an object with id, path and position")
        dev_id = body["id"]
        if not isinstance(dev_id, str) or not ATV_ID_RE.fullmatch(dev_id):
            raise AtvRefusal("bad_request", "id is not a valid Apple TV id")
        position = self._position(body.get("position", 0))
        rel = atv_media_file(self.media_root, body["path"])
        with self._cv:
            dev = next((dict(d) for d in self._devices if d["id"] == dev_id), None)
        if dev is None:
            raise AtvRefusal("not_found")
        if not dev["ready"]:
            raise AtvRefusal("not_paired")
        if not os.path.exists(self.python):
            self.log("atv: play refused, helper missing: %s" % self.python)
            raise AtvRefusal("unreachable", "The Apple TV helper is not installed on the box.")
        src = self.route_src(dev["address"])
        if not src:
            raise AtvRefusal("unreachable")
        url = atv_media_url(src, rel, int(self.wall()) if self.cache_bust else None)
        fd = self._take_lock()
        self._cancel_scan.set()
        started = self.clock()
        try:
            warm = self._take_warm()
            res = None
            if warm is not None:
                request = {"id": dev_id, "address": dev["address"], "url": url, "position": float("%.3f" % position),
                           "storage": self.storage}
                try:
                    res = warm.play(request, ATV_PLAY_TIMEOUT_S)
                except AtvWarmUnavailable:
                    warm.kill()      # it could not take the request, so nothing was sent: the ordinary path runs
                    self.log("atv: warm launcher could not take the play, playing the ordinary way")
                except subprocess.TimeoutExpired:
                    self.log("atv: play killed after %d s (%s, warm)" % (ATV_PLAY_TIMEOUT_S, dev_id))
                    raise AtvRefusal("timeout") from None
            if res is None:
                argv = self._argv("play", "--id", dev_id, "--address", dev["address"], "--url", url,
                                  "--position", "%.3f" % position, "--storage", self.storage)
                try:
                    res = self.runner(argv, ATV_PLAY_TIMEOUT_S, stderr=True)
                except subprocess.TimeoutExpired:
                    self.log("atv: play killed after %d s (%s)" % (ATV_PLAY_TIMEOUT_S, dev_id))
                    raise AtvRefusal("timeout") from None
                except (OSError, subprocess.SubprocessError) as e:
                    self.log("atv: play could not run: %s" % type(e).__name__)
                    raise AtvRefusal("unreachable") from None
            rc, out, *rest = res
            err = rest[0] if rest else b""
        finally:
            self._drop_lock(fd)
            with self._cv:
                self._playing = False
        took = max(self.clock() - started, 0.0)
        split = atv_phase_text(*atv_phases(err))
        try:
            doc = json.loads(out.decode("utf-8", "replace"))
        except ValueError:
            doc = None
        if rc == 0 and isinstance(doc, dict) and doc.get("ok") is True:
            self.log("atv: play sent to %s in %.1f s%s" % (dev_id, took, " (%s)" % split if split else ""))
            return {"ok": True, "device": dev["name"]}
        code = doc.get("error") if isinstance(doc, dict) else None
        code = code if code in ATV_MESSAGES and code != "busy" else "unreachable"
        self.log("atv: play to %s refused: %s (exit %s) after %.1f s%s" % (dev_id, code, rc, took,
                                                                           " (%s)" % split if split else ""))
        raise AtvRefusal(code)

    def _take_lock(self) -> int:
        """The one-launch-at-a-time lock: a non-blocking flock on a file that no child inherits."""
        try:
            fd = os.open(self.lock_path, os.O_RDWR | os.O_CREAT | os.O_CLOEXEC, 0o600)
        except OSError as e:
            self.log("atv: lock file unusable: %s" % e)
            raise AtvRefusal("unreachable") from None
        try:
            fcntl.flock(fd, fcntl.LOCK_EX | fcntl.LOCK_NB)
        except OSError:
            os.close(fd)
            raise AtvRefusal("busy") from None
        return fd

    @staticmethod
    def _drop_lock(fd: int) -> None:
        try:
            fcntl.flock(fd, fcntl.LOCK_UN)   # explicit, so a stray copy of the descriptor cannot keep the lock
        finally:
            os.close(fd)


# ------------------------------------------------------------------------ HTTP --

ROUTES = (
    (re.compile(r"/v1/health"), {"GET": "health"}),
    (re.compile(r"/v1/profiles"), {"GET": "profiles"}),
    (re.compile(r"/v1/whoami"), {"GET": "whoami"}),
    (re.compile(r"/v1/setup/status"), {"GET": "setup_status"}),
    (re.compile(r"/v1/setup/profile"), {"GET": "setup_profile", "HEAD": "setup_profile"}),
    (re.compile(r"/v1/setup/profile\.crt"), {"GET": "setup_crt", "HEAD": "setup_crt"}),
    (re.compile(r"/v1/setup/seen"), {"GET": "setup_seen", "POST": "setup_seen"}),
    (re.compile(r"/v1/magic/presets"), {"GET": "magic_get", "PUT": "magic_put"}),
    (re.compile(r"/v1/atv/devices"), {"GET": "atv_devices"}),
    (re.compile(r"/v1/atv/play"), {"POST": "atv_play"}),
    (re.compile(r"/v1/profiles/([^/]*)"), {"PUT": "put_profile"}),
    (re.compile(r"/v1/profiles/([^/]*)/state"), {"GET": "state"}),
    (re.compile(r"/v1/profiles/([^/]*)/merge"), {"POST": "merge"}),
    (re.compile(r"/v1/profiles/([^/]*)/adopt"), {"POST": "adopt"}),
)


def _no_dups(pairs):
    d = {}
    for k, v in pairs:
        if k in d:
            raise ValueError("duplicate key")
        d[k] = v
    return d


def _no_constants(name):
    raise ValueError("bad number " + name)


class Handler(BaseHTTPRequestHandler):
    server_version = "kidsmedia-state"
    sys_version = ""
    timeout = 10  # seconds per socket read: a stalled client cannot hold a thread

    # one line per request, no query string
    def log_request(self, code="-", size="-"):
        path = (self.path or "").split("?", 1)[0][:120]
        self.server.log("%s %s %s" % (self.command, ascii(path)[1:-1], code))

    def log_message(self, fmt, *args):
        self.server.log("http: " + (fmt % args))

    def send_error(self, code, message=None, explain=None):
        self._reply(code, {"error": message or self.responses.get(code, ("error",))[0]})

    def _reply(self, status: int, payload, extra=None) -> None:
        body = json.dumps(payload, separators=(",", ":")).encode("ascii")
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        self.send_header("Connection", "close")
        for k, v in (extra or {}).items():
            self.send_header(k, v)
        self.end_headers()
        if self.command != "HEAD":
            self.wfile.write(body)
        self.close_connection = True

    def _reply_bytes(self, ctype: str, data: bytes) -> None:
        self.send_response(200)
        self.send_header("Content-Type", ctype)
        self.send_header("Content-Length", str(len(data)))
        self.send_header("Cache-Control", "no-cache")
        self.send_header("Connection", "close")
        self.end_headers()
        if self.command != "HEAD":
            self.wfile.write(data)
        self.close_connection = True

    def _discard_body(self) -> None:
        """A POST to /v1/setup/seen carries nothing we read; take it off the socket within the size limits."""
        if self.headers.get("Transfer-Encoding"):
            raise ApiError(411, "Content-Length required")
        cl = self.headers.get("Content-Length")
        if cl is None:
            return
        if not (cl.isascii() and cl.isdigit()):
            raise ApiError(400, "bad Content-Length")
        n = int(cl)
        if n > MAX_BODY:
            if n <= MAX_DRAIN:
                self.rfile.read(n)
            raise ApiError(413, "body too large (max %d bytes)" % MAX_BODY)
        self.rfile.read(n)

    def _read_body(self):
        if self.headers.get("Transfer-Encoding"):
            raise ApiError(411, "Content-Length required")
        cl = self.headers.get("Content-Length")
        if cl is None:
            raise ApiError(411, "Content-Length required")
        if not (cl.isascii() and cl.isdigit()):
            raise ApiError(400, "bad Content-Length")
        n = int(cl)
        if n > MAX_BODY:
            if n <= MAX_DRAIN:  # drain so the proxy sees a clean reply, not a reset
                self.rfile.read(n)
            raise ApiError(413, "body too large (max %d bytes)" % MAX_BODY)
        raw = self.rfile.read(n)
        if len(raw) != n:
            raise ApiError(400, "body shorter than Content-Length")
        try:
            return json.loads(raw.decode("utf-8"), object_pairs_hook=_no_dups,
                              parse_constant=_no_constants)
        except (ValueError, RecursionError):
            raise ApiError(400, "body is not valid JSON") from None

    def _check_origin(self) -> None:
        """Block cross-site writes: a browser always sends Origin on a POST/PUT."""
        origin = self.headers.get("Origin")
        if origin is None:
            return
        host = (self.headers.get("Host") or "").lower()
        if not host or urlsplit(origin).netloc.lower() != host:
            raise ApiError(403, "cross-origin write refused")

    def _dispatch(self) -> None:
        method = self.command
        path = self.path.split("?", 1)[0].split("#", 1)[0]
        if path.startswith("/state/"):  # direct hits; nginx strips this prefix
            path = path[len("/state"):]
        store: Store = self.server.store
        for rx, handlers in ROUTES:
            m = rx.fullmatch(path)
            if not m:
                continue
            action = handlers.get(method)
            if action is None:
                raise ApiError(405, "method not allowed", allow=", ".join(sorted(handlers)))
            if method not in ("GET", "HEAD") and not action.startswith("setup_"):
                self._check_origin()   # the setup routes change no profile data, so no Origin check
            pid = m.group(1) if m.groups() else None
            if action == "health":
                return self._reply(200, store.health())
            if action == "profiles":
                return self._reply(200, store.list_profiles())
            if action == "state":
                return self._reply(200, store.get_state(pid))
            if action == "magic_get":
                return self._reply(200, store.get_presets(self._query_param("video")))
            if action == "atv_devices":
                return self._reply(200, self.server.atv.devices(self._atv_refresh()))
            if action == "whoami":
                ip = trusted_client_ip(self.client_address[0], self.headers.get("X-Real-IP"))
                return self._reply(200, store.whoami(self._fp_param(), ip))
            if action.startswith("setup_"):
                ip = trusted_client_ip(self.client_address[0], self.headers.get("X-Real-IP"))
                if action == "setup_status":
                    return self._reply(200, store.setup_status(ip))
                if action == "setup_seen":
                    if method == "POST":
                        self._discard_body()
                    secure = (self.headers.get("X-Forwarded-Proto") or "").strip().lower() == "https"
                    return self._reply(200, store.setup_seen(ip, self._query_param("step"), secure))
                kind = "profile" if action == "setup_profile" else "crt"
                return self._reply_bytes(*store.setup_file(ip, kind, record=method == "GET"))
            body = self._read_body()
            if action == "atv_play":
                return self._reply(*self.server.atv.play(body))
            if action == "magic_put":
                return self._reply(200, store.put_presets(self._query_param("video"), body))
            if action == "put_profile":
                return self._reply(200, store.put_profile(pid, body))
            if action == "adopt":
                return self._reply(200, store.adopt(pid, body))
            return self._reply(200, store.merge(pid, body))
        raise ApiError(404, "not found")

    def _query_param(self, name: str) -> str:
        """?<name>=<value>, exactly once."""
        try:   # strict: a percent-escape that is not valid UTF-8 is a 400, never a U+FFFD inside a key
            values = parse_qs(urlsplit(self.path).query, keep_blank_values=True,
                              max_num_fields=10, errors="strict").get(name, [])
        except ValueError:
            raise ValidationError("bad query string") from None
        if len(values) != 1:
            raise ValidationError("%s is required, exactly once" % name)
        return values[0]

    def _atv_refresh(self) -> bool:
        """?refresh=1 asks for a new scan; absent means serve the cache. A page on another site may not ask."""
        try:
            values = parse_qs(urlsplit(self.path).query, keep_blank_values=True,
                              max_num_fields=10, errors="strict").get("refresh", [])
        except ValueError:
            raise ValidationError("bad query string") from None
        if not values:
            return False
        if values != ["1"]:
            raise ValidationError("refresh must be 1")
        if self.headers.get("Sec-Fetch-Site") == "cross-site":
            raise ApiError(403, "cross-site request refused")
        return True

    def _fp_param(self) -> str:
        """?fp=<percent-encoded fingerprint>, exactly once. A page on another site may not ask."""
        if self.headers.get("Sec-Fetch-Site") == "cross-site":
            raise ApiError(403, "cross-site request refused")
        return self._query_param("fp")

    def _handle(self) -> None:
        try:
            self._dispatch()
        except ApiError as e:
            self._reply(e.status, {"error": e.message}, {"Allow": e.allow} if e.allow else None)
        except ValidationError as e:
            self._reply(400, {"error": str(e)})
        except (TimeoutError, ConnectionError) as e:  # the client went away or stalled
            self.server.log("client dropped: %s" % type(e).__name__)
            self.close_connection = True
        except OSError as e:
            self.server.log("storage error: %s" % e)
            self._reply(500, {"error": "storage error"})
        except Exception:  # never a stack trace to the client
            self.server.log("internal error:\n" + traceback.format_exc())
            self._reply(500, {"error": "internal error"})

    do_GET = do_PUT = do_POST = do_DELETE = do_PATCH = do_HEAD = do_OPTIONS = _handle


class Server(ThreadingHTTPServer):
    daemon_threads = True
    request_queue_size = 16
    allow_reuse_address = True

    def __init__(self, addr, store: Store, log=None, atv: AtvHub | None = None):
        self.store = store
        self.log = log or store.log
        self.atv = atv or AtvHub(lock_path=os.path.join(store.root, "atv.lock"), log=self.log)
        super().__init__(addr, Handler)

    def handle_error(self, request, client_address):  # socket-level noise, one line
        self.log("connection error: %s" % (sys.exc_info()[1],))


def make_server(store: Store, host: str = "127.0.0.1", port: int = 8081, atv: AtvHub | None = None) -> Server:
    return Server((host, port), store, atv=atv)


def main(argv=None) -> int:
    ap = argparse.ArgumentParser(description="kidsmedia state service")
    ap.add_argument("--state-dir", default="/srv/state/kidsmedia")
    ap.add_argument("--host", default="127.0.0.1")
    ap.add_argument("--port", type=int, default=8081)
    ap.add_argument("--media-root", default=ATV_DEFAULT_MEDIA_ROOT, help="what nginx serves at /media/ (Apple TV hand-off)")
    ap.add_argument("--atv-python", default=ATV_DEFAULT_PYTHON, help="the venv python that runs tools/atv_bridge.py")
    ap.add_argument("--atv-storage", default=ATV_DEFAULT_STORAGE, help="pyatv pairing file (mode 600)")
    args = ap.parse_args(argv)
    if args.host not in ("127.0.0.1", "::1", "localhost"):
        print("refusing to listen on %s: loopback only" % args.host, file=sys.stderr)
        return 2
    os.umask(0o027)
    try:
        store = Store(args.state_dir)
    except OSError as e:
        print("cannot open state dir: %s" % e, file=sys.stderr)
        return 1
    atv = AtvHub(media_root=args.media_root, python=args.atv_python, storage=args.atv_storage,
                 lock_path=os.path.join(args.state_dir, "atv.lock"), log=store.log,
                 cache_bust=os.environ.get("KIDSMEDIA_ATV_CACHE_BUST") == "1")
    server = make_server(store, args.host, args.port, atv=atv)
    signal.signal(signal.SIGTERM, lambda *_: threading.Thread(target=server.shutdown).start())
    store.log("kidsmedia-state listening on %s:%d, state in %s, %d profiles"
              % (args.host, args.port, args.state_dir, len(store._profiles)))
    try:
        server.serve_forever()
    finally:
        atv.close()     # the warm launcher must not outlive the service
    return 0


if __name__ == "__main__":
    sys.exit(main())
