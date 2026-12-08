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
"""
from __future__ import annotations

import argparse
import json
import math
import os
import re
import shutil
import signal
import sys
import threading
import time
import traceback
import unicodedata
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import urlsplit

VERSION = 1
MAX_BODY = 64 * 1024
MAX_DRAIN = 256 * 1024
MAX_ENTRIES = 5000
MAX_PROFILES = 50
MAX_INT = 2 ** 53
TOMBSTONE_MS = 90 * 24 * 3600 * 1000
CLAMP_MS = 60 * 1000
SNAPSHOT_KEEP = 14

PROFILE_ID_RE = re.compile(r"[a-z0-9-]{1,24}")
KEY_RE = re.compile(r"[a-z]+:[ -~]{1,200}")
MEMBER_RE = re.compile(r"[A-Za-z0-9_.-]{1,32}")
COLOR_RE = re.compile(r"#[0-9a-fA-F]{6}")
DAY_RE = re.compile(r"\d{4}-\d{2}-\d{2}")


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


def validate_profiles_doc(doc) -> dict:
    if (not isinstance(doc, dict) or doc.get("version") != VERSION
            or not isinstance(doc.get("profiles"), list) or len(doc["profiles"]) > MAX_PROFILES):
        raise ValidationError("not a profiles document")
    seen = set()
    for p in doc["profiles"]:
        if not isinstance(p, dict) or set(p) != {"id", "name", "emoji", "color"}:
            raise ValidationError("bad profile record")
        validate_profile_id(p["id"])
        validate_profile_body({k: p[k] for k in ("name", "emoji", "color")})
        if p["id"] in seen:
            raise ValidationError("duplicate profile")
        seen.add(p["id"])
    return doc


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


class Store:
    """All state, one lock. Every public method is safe to call from any thread."""

    def __init__(self, root: str, clock_ms=None, log=None):
        if not os.path.isdir(root):
            raise FileNotFoundError("state dir missing: " + root)
        self.root = root
        self.clock_ms = clock_ms or (lambda: int(time.time() * 1000))
        self.log = log or _default_log
        self.lock = threading.Lock()
        self.profiles_path = os.path.join(root, "profiles.json")
        self.pdir = os.path.join(root, "profiles")
        self.sdir = os.path.join(root, "snapshots")
        os.makedirs(self.pdir, exist_ok=True)
        os.makedirs(self.sdir, exist_ok=True)
        self._snap_day = None
        self._clean_tmp()
        doc = self._load(self.profiles_path, "profiles.json", validate_profiles_doc,
                         {"version": VERSION, "profiles": []})
        self._profiles = doc["profiles"]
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
            for rel in ["profiles.json"] + ["profiles/" + n for n in names]:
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

    # -- operations --
    def health(self) -> dict:
        with self.lock:
            return {"ok": True, "version": VERSION, "profiles": len(self._profiles)}

    def list_profiles(self) -> dict:
        with self.lock:
            return {"profiles": [dict(p) for p in self._profiles]}

    def put_profile(self, pid: str, body) -> dict:
        validate_profile_id(pid)
        record = dict(id=pid, **validate_profile_body(body))
        with self.lock:
            profiles = [dict(p) for p in self._profiles]
            for i, p in enumerate(profiles):
                if p["id"] == pid:
                    if p == record:
                        return record
                    profiles[i] = record
                    break
            else:
                if len(profiles) >= MAX_PROFILES:
                    raise ApiError(409, "profile limit reached (%d)" % MAX_PROFILES)
                profiles.append(record)
            self._commit(self.profiles_path, self._dump({"version": VERSION, "profiles": profiles}))
            self._profiles = profiles
            self._states.setdefault(pid, {"rev": 0, "wall": 0, "entries": {}})
            return record

    def _state_of(self, pid: str) -> dict:
        validate_profile_id(pid)
        st = self._states.get(pid)
        if st is None:
            raise ApiError(404, "unknown profile")
        return st

    def get_state(self, pid: str) -> dict:
        with self.lock:
            st = self._state_of(pid)
            return {"rev": st["rev"], "entries": dict(st["entries"])}

    def merge(self, pid: str, body) -> dict:
        incoming = validate_merge_body(body)
        with self.lock:
            st = self._state_of(pid)
            now = self._now()
            new, changed, clamped = merge_entries(st["entries"], incoming, now)
            if len(new) > MAX_ENTRIES:
                raise ApiError(409, "profile entry limit reached (%d)" % MAX_ENTRIES)
            if changed:
                doc = {"rev": st["rev"] + 1, "wall": now, "entries": new}
                path = os.path.join(self.pdir, pid + ".json")
                self._commit(path, self._dump({"version": VERSION, **doc}))
                self._states[pid] = st = doc
                self._floor = max(self._floor, now)
            return {"rev": st["rev"], "entries": dict(st["entries"]), "clamped": clamped}


# ------------------------------------------------------------------------ HTTP --

ROUTES = (
    (re.compile(r"/v1/health"), {"GET": "health"}),
    (re.compile(r"/v1/profiles"), {"GET": "profiles"}),
    (re.compile(r"/v1/profiles/([^/]*)"), {"PUT": "put_profile"}),
    (re.compile(r"/v1/profiles/([^/]*)/state"), {"GET": "state"}),
    (re.compile(r"/v1/profiles/([^/]*)/merge"), {"POST": "merge"}),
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
            if method != "GET":
                self._check_origin()
            pid = m.group(1) if m.groups() else None
            if action == "health":
                return self._reply(200, store.health())
            if action == "profiles":
                return self._reply(200, store.list_profiles())
            if action == "state":
                return self._reply(200, store.get_state(pid))
            body = self._read_body()
            if action == "put_profile":
                return self._reply(200, store.put_profile(pid, body))
            return self._reply(200, store.merge(pid, body))
        raise ApiError(404, "not found")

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

    def __init__(self, addr, store: Store, log=None):
        self.store = store
        self.log = log or store.log
        super().__init__(addr, Handler)

    def handle_error(self, request, client_address):  # socket-level noise, one line
        self.log("connection error: %s" % (sys.exc_info()[1],))


def make_server(store: Store, host: str = "127.0.0.1", port: int = 8081) -> Server:
    return Server((host, port), store)


def main(argv=None) -> int:
    ap = argparse.ArgumentParser(description="kidsmedia state service")
    ap.add_argument("--state-dir", default="/srv/state/kidsmedia")
    ap.add_argument("--host", default="127.0.0.1")
    ap.add_argument("--port", type=int, default=8081)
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
    server = make_server(store, args.host, args.port)
    signal.signal(signal.SIGTERM, lambda *_: threading.Thread(target=server.shutdown).start())
    store.log("kidsmedia-state listening on %s:%d, state in %s, %d profiles"
              % (args.host, args.port, args.state_dir, len(store._profiles)))
    server.serve_forever()
    return 0


if __name__ == "__main__":
    sys.exit(main())
