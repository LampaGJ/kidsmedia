#!/usr/bin/env python3
"""Tests for the Apple TV hand-off in tools/state_service.py (issue #105). Run: python3 -I tools/test_state_atv.py

@pocTriage: committed unittest suite; a stub bridge stands in for pyatv, a temp folder for /srv/media,
localhost ephemeral port only, no LAN socket, no Apple TV, no Pi. Contract: docs/apple-tv.md.
"""
import errno
import fcntl
import http.client
import io
import json
import os
import shutil
import signal
import subprocess
import sys
import tempfile
import threading
import time
import unittest
from unittest import mock

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)  # -I drops the script dir from sys.path; add it back on purpose
import state_service as S  # noqa: E402

LIVING = {"id": "7E:B5:15:82:42:13", "name": "Living Room", "model": "Apple TV 4K", "address": "192.168.68.20",
          "ready": True, "reason": None}
BASEMENT = {"id": "46:E4:CE:F7:C7:4A", "name": "Basement Apple TV", "model": "Apple TV 4", "address": "192.168.68.81",
            "ready": False, "reason": "not_paired"}
FILM = "Movies/Up/Up (1080p HD).mp4"
BOX = "192.168.68.54"


def quiet(_msg):
    pass


class Clock:
    def __init__(self, t=1000.0):
        self.t = t

    def __call__(self):
        return self.t


class Bridge:
    """Stands in for the bridge subprocess: records every call and answers from a script."""

    def __init__(self):
        self.calls = []
        self.scan_doc = {"ok": True, "devices": [LIVING, BASEMENT]}
        self.scan_error = None
        self.play_reply = (0, b'{"ok":true,"device":"Living Room"}\n')
        self.play_error = None
        self.play_err = b""                  # what the bridge writes on stderr: its phase line (#108)
        self.hold = None                     # an Event: the scan waits until it is set (or cancelled)
        self.started = threading.Event()
        self.on_play = None

    def __call__(self, argv, timeout, cancel=None, stderr=False):
        self.calls.append((list(argv), timeout))
        if argv[6] == "scan":
            self.started.set()
            while self.hold is not None and not self.hold.wait(0.01):
                if cancel is not None and cancel.is_set():
                    raise S.AtvCancelled()
            if self.scan_error:
                raise self.scan_error
            return 0, json.dumps(self.scan_doc).encode()
        if self.on_play:
            self.on_play()
        if self.play_error:
            raise self.play_error
        return (*self.play_reply, self.play_err)

    def scans(self):
        return [c for c in self.calls if c[0][6] == "scan"]

    def plays(self):
        return [c for c in self.calls if c[0][6] == "play"]


class Base(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.mkdtemp(prefix="kidsatv-test-")
        self.addCleanup(shutil.rmtree, self.tmp, True)
        self.media = os.path.join(self.tmp, "media")
        self.outside = os.path.join(self.tmp, "outside")
        for d in ("Movies/Up", "TV Shows/Bluey", ".kidsmedia", "Movies/dir.mp4"):
            os.makedirs(os.path.join(self.media, d))
        os.makedirs(self.outside)
        for rel in (FILM, "Movies/Up/other.MP4", "TV Shows/Bluey/Café 100%.m4v", "Movies/Up/film.mkv", "notes.txt",
                    ".kidsmedia/secret.mp4"):
            with open(os.path.join(self.media, rel), "wb") as fh:
                fh.write(b"x")
        with open(os.path.join(self.outside, "out.mp4"), "wb") as fh:
            fh.write(b"x")
        os.symlink(os.path.join(self.outside, "out.mp4"), os.path.join(self.media, "Movies", "escape.mp4"))
        os.symlink(self.outside, os.path.join(self.media, "Movies", "linkdir"))
        os.symlink(os.path.join(self.media, FILM), os.path.join(self.media, "Movies", "alias.mp4"))
        os.symlink(os.path.join(self.media, ".kidsmedia", "secret.mp4"), os.path.join(self.media, "Movies", "dotlink.mp4"))
        self.clock = Clock()
        self.wall = Clock(1_800_000_000.0)
        self.bridge = Bridge()
        self.logs = []
        self.hub = S.AtvHub(media_root=self.media, python=sys.executable, bridge="/opt/kidsmedia/tools/atv_bridge.py",
                            storage="/srv/state/pyatv.conf", lock_path=os.path.join(self.tmp, "atv.lock"),
                            runner=self.bridge, route_src=lambda addr: BOX, clock=self.clock, wall=self.wall,
                            log=self.logs.append, warm=False)     # the warm launcher has its own tests (WarmLauncher); never a real child here
        self.addCleanup(self.hub.wait_idle, 5)

    def seed(self):
        """One finished scan, so the hub knows the devices."""
        self.hub.devices(refresh=True)
        self.assertTrue(self.hub.wait_idle(5))

    def play(self, **over):
        body = {"id": LIVING["id"], "path": FILM, "position": 12.5}
        body.update(over)
        return self.hub.play({k: v for k, v in body.items() if v is not ...})


class MediaPath(Base):
    def refused(self, path):
        with self.assertRaises(S.AtvRefusal, msg=repr(path)) as cm:
            S.atv_media_file(self.media, path)
        return cm.exception.code

    def test_good_paths_are_accepted_unchanged(self):
        for p in (FILM, "Movies/Up/other.MP4", "TV Shows/Bluey/Café 100%.m4v", "Movies/alias.mp4"):
            self.assertEqual(S.atv_media_file(self.media, p), p)

    def test_traversal_and_odd_shapes_are_bad_request(self):
        for p in ("../outside/out.mp4", "Movies/../../outside/out.mp4", "Movies/Up/../Up/Up (1080p HD).mp4", "./Movies/Up/other.MP4",
                  "Movies/./Up/other.MP4", "Movies//Up/other.MP4", "Movies/Up/other.MP4/", "Movies\\Up\\other.MP4",
                  "Movies/Up/other.MP4\x00.txt", "Movies/Up/oth\ner.MP4", "Movies/Up/\x7f.mp4", "", "/", "..", ".",
                  ".kidsmedia/secret.mp4", "Movies/.hidden.mp4", "a" * 2000 + ".mp4", "\ud800.mp4"):
            self.assertEqual(self.refused(p), "bad_request", repr(p))

    def test_absolute_paths_are_bad_request(self):
        for p in (os.path.join(self.media, FILM), "/etc/passwd.mp4", "/" + FILM, os.path.join(self.outside, "out.mp4")):
            self.assertEqual(self.refused(p), "bad_request", p)

    def test_not_a_string_is_bad_request(self):
        for p in (None, 5, 1.5, True, [FILM], {"p": FILM}, b"Movies/Up/other.MP4"):
            self.assertEqual(self.refused(p), "bad_request", repr(p))

    def test_wrong_extension_is_bad_request(self):
        for p in ("Movies/Up/film.mkv", "notes.txt", "Movies/Up/other.mp4.txt", "Movies/Up/other", "Movies/Up/.mp4x"):
            self.assertEqual(self.refused(p), "bad_request", p)

    def test_symlink_escape_is_bad_request(self):
        for p in ("Movies/escape.mp4", "Movies/linkdir/out.mp4", "Movies/dotlink.mp4"):
            self.assertEqual(self.refused(p), "bad_request", p)

    def test_a_missing_file_or_a_folder_is_not_found(self):
        for p in ("Movies/Up/nope.mp4", "Movies/dir.mp4", "Nothing/here.m4v"):
            self.assertEqual(self.refused(p), "not_found", p)

    def test_the_media_root_may_itself_be_a_symlink(self):
        link = os.path.join(self.tmp, "media-link")
        os.symlink(self.media, link)
        self.assertEqual(S.atv_media_file(link, FILM), FILM)
        self.assertEqual(self.refused_in(link, "Movies/escape.mp4"), "bad_request")

    def refused_in(self, root, path):
        with self.assertRaises(S.AtvRefusal) as cm:
            S.atv_media_file(root, path)
        return cm.exception.code


class UrlBuilding(Base):
    def test_each_segment_is_percent_encoded_like_web_lib_mediaPath(self):
        self.assertEqual(S.atv_media_url(BOX, FILM), "http://192.168.68.54/media/Movies/Up/Up%20%281080p%20HD%29.mp4")
        self.assertEqual(S.atv_media_url(BOX, "TV Shows/Bluey/Café 100%.m4v"),
                         "http://192.168.68.54/media/TV%20Shows/Bluey/Caf%C3%A9%20100%25.m4v")
        self.assertEqual(S.atv_media_url(BOX, "a/it's!*~_-.mp4"), "http://192.168.68.54/media/a/it%27s%21%2A~_-.mp4")

    def test_cache_buster_is_off_by_default_and_a_query_when_on(self):
        self.seed()
        self.play()
        self.assertNotIn("?t=", self.bridge.plays()[0][0][self.bridge.plays()[0][0].index("--url") + 1])
        on = S.AtvHub(media_root=self.media, python=sys.executable, lock_path=os.path.join(self.tmp, "b.lock"),
                      runner=self.bridge, route_src=lambda a: BOX, wall=self.wall, log=quiet, cache_bust=True, warm=False)
        on.devices(refresh=True)
        on.wait_idle(5)
        on.play({"id": LIVING["id"], "path": FILM})
        argv = self.bridge.plays()[-1][0]
        self.assertEqual(argv[argv.index("--url") + 1], "http://192.168.68.54/media/Movies/Up/Up%20%281080p%20HD%29.mp4?t=1800000000")

    def test_route_src_asks_ip_route_get_with_a_list_and_no_shell(self):
        cp = subprocess.CompletedProcess([], 0, stdout="192.168.68.20 dev wlan0 src 192.168.68.54 uid 996 \n    cache \n")
        with mock.patch.object(S.subprocess, "run", return_value=cp) as run:
            self.assertEqual(S.atv_route_src("192.168.68.20"), "192.168.68.54")
        args, kw = run.call_args
        self.assertEqual(args[0], ["ip", "-4", "route", "get", "192.168.68.20"])
        self.assertIs(kw.get("shell"), False)
        self.assertIs(kw.get("close_fds"), True)

    def test_route_src_refuses_bad_input_and_loopback(self):
        with mock.patch.object(S.subprocess, "run") as run:
            for bad in ("kidsmedia.local", "192.168.68.20; reboot", "::1", "", "999.1.1.1"):
                self.assertIsNone(S.atv_route_src(bad))
            run.assert_not_called()
        for out in ("127.0.0.1 dev lo src 127.0.0.1 uid 0\n", "no route here\n", ""):
            with mock.patch.object(S.subprocess, "run", return_value=subprocess.CompletedProcess([], 0, stdout=out)):
                self.assertIsNone(S.atv_route_src("192.168.68.20"))
        with mock.patch.object(S.subprocess, "run", side_effect=FileNotFoundError("ip")):
            self.assertIsNone(S.atv_route_src("192.168.68.20"))


class IdAndBody(Base):
    def test_bad_ids_are_bad_request_and_never_reach_the_bridge(self):
        self.seed()
        for bad in ("", "-x", "--help", "a b", "a;b", "../x", "$(id)", "x" * 65, "abc", "id\n1234", 5, None, ["x"]):
            status, doc = self.play(id=bad)
            self.assertEqual((status, doc["error"]), (400, "bad_request"), repr(bad))
        self.assertEqual(self.bridge.plays(), [])

    def test_an_id_that_is_not_in_the_last_scan_is_not_found(self):
        self.seed()
        status, doc = self.play(id="AA:BB:CC:DD:EE:FF")
        self.assertEqual((status, doc["ok"], doc["error"]), (200, False, "not_found"))
        self.assertEqual(self.bridge.plays(), [])

    def test_before_any_scan_every_id_is_not_found(self):
        self.assertEqual(self.play()[1]["error"], "not_found")

    def test_a_device_without_credentials_is_not_paired_and_never_launched(self):
        self.seed()
        status, doc = self.play(id=BASEMENT["id"])
        self.assertEqual((status, doc["error"]), (200, "not_paired"))
        self.assertEqual(self.bridge.plays(), [])

    def test_body_must_be_exactly_id_path_and_optional_position(self):
        self.seed()
        for body in (None, [], "x", 5, {}, {"id": LIVING["id"]}, {"path": FILM},
                     {"id": LIVING["id"], "path": FILM, "url": "http://evil/x.mp4"},
                     {"id": LIVING["id"], "path": FILM, "app": "com.evil"},
                     {"id": LIVING["id"], "path": FILM, "position": 1, "scheme": "evil://"}):
            status, doc = self.hub.play(body)
            self.assertEqual((status, doc["ok"], doc["error"]), (400, False, "bad_request"), repr(body))
        self.assertEqual(self.bridge.plays(), [])

    def test_position_must_be_a_finite_number_and_is_clamped_to_zero_and_up(self):
        self.seed()
        for bad in ("12", True, False, None, [1], float("nan"), float("inf"), -float("inf"), 1e999):
            self.assertEqual(self.play(position=bad)[1]["error"], "bad_request", repr(bad))
        self.assertEqual(self.bridge.plays(), [])

        def sent(p):
            self.bridge.calls.clear()
            self.assertTrue(self.play(position=p)[1]["ok"])
            argv = self.bridge.plays()[0][0]
            return argv[argv.index("--position") + 1]
        self.assertEqual(sent(-5), "0.000")
        self.assertEqual(sent(-0.0), "0.000")
        self.assertEqual(sent(0), "0.000")
        self.assertEqual(sent(123.4567), "123.457")
        self.assertEqual(sent(10 ** 12), "%.3f" % S.ATV_MAX_POSITION)
        self.bridge.calls.clear()
        self.assertTrue(self.hub.play({"id": LIVING["id"], "path": FILM})[1]["ok"])   # position left out
        argv = self.bridge.plays()[0][0]
        self.assertEqual(argv[argv.index("--position") + 1], "0.000")


class PlayFlow(Base):
    def test_success_launches_the_exact_command_and_names_the_device(self):
        self.seed()
        status, doc = self.play()
        self.assertEqual((status, doc), (200, {"ok": True, "device": "Living Room"}))
        argv, timeout = self.bridge.plays()[0]
        self.assertEqual(argv, ["nice", "-n", "19", sys.executable, "-I", "/opt/kidsmedia/tools/atv_bridge.py", "play",
                                "--id", LIVING["id"], "--address", "192.168.68.20",
                                "--url", "http://192.168.68.54/media/Movies/Up/Up%20%281080p%20HD%29.mp4",
                                "--position", "12.500", "--storage", "/srv/state/pyatv.conf"])
        self.assertEqual(timeout, S.ATV_PLAY_TIMEOUT_S)

    def test_the_url_comes_from_the_route_to_that_apple_tv(self):
        self.seed()
        asked = []
        self.hub.route_src = lambda addr: asked.append(addr) or "10.42.0.1"
        self.assertTrue(self.play()[1]["ok"])
        self.assertEqual(asked, ["192.168.68.20"])
        argv = self.bridge.plays()[0][0]
        self.assertTrue(argv[argv.index("--url") + 1].startswith("http://10.42.0.1/media/"))

    def test_no_route_to_the_apple_tv_is_unreachable(self):
        self.seed()
        self.hub.route_src = lambda addr: None
        self.assertEqual(self.play()[1]["error"], "unreachable")
        self.assertEqual(self.bridge.plays(), [])

    def test_missing_helper_is_unreachable_and_nothing_runs(self):
        self.seed()
        self.hub.python = os.path.join(self.tmp, "no-venv", "bin", "python")
        status, doc = self.play()
        self.assertEqual((status, doc["error"]), (200, "unreachable"))
        self.assertEqual(self.bridge.plays(), [])

    def test_a_bad_path_is_refused_before_the_bridge(self):
        self.seed()
        for p, code in (("../x.mp4", "bad_request"), ("Movies/escape.mp4", "bad_request"), ("notes.txt", "bad_request"),
                        ("Movies/nope.mp4", "not_found")):
            status, doc = self.play(path=p)
            self.assertEqual((status, doc["error"]), (400 if code == "bad_request" else 200, code), p)
        self.assertEqual(self.bridge.plays(), [])

    def test_every_error_code_in_the_contract_comes_back_with_plain_words(self):
        self.seed()
        for code in ("not_found", "not_paired", "unreachable", "infuse_missing", "timeout"):
            self.bridge.play_reply = (1, json.dumps({"ok": False, "error": code, "message": "SECRET-DETAIL"}).encode())
            status, doc = self.play()
            self.assertEqual((status, doc["ok"], doc["error"]), (200, False, code), code)
            self.assertEqual(doc["message"], S.ATV_MESSAGES[code])
            self.assertNotIn("SECRET", json.dumps(doc))
        self.bridge.play_reply = (1, b'{"ok":false,"error":"bad_request","message":"x"}')
        status, doc = self.play()
        self.assertEqual((status, doc["error"]), (400, "bad_request"))
        self.assertEqual(set(S.ATV_MESSAGES), {"bad_request", "not_found", "not_paired", "unreachable", "infuse_missing",
                                               "busy", "timeout"})

    def test_garbage_from_the_bridge_is_unreachable(self):
        self.seed()
        for reply in ((0, b""), (0, b"not json"), (1, b""), (0, b"[]"), (0, b'{"ok":"yes"}'), (0, b'{"ok":false}'),
                      (0, b'{"ok":false,"error":"busy"}'), (1, b'{"ok":false,"error":"rm -rf"}'), (139, b"")):
            self.bridge.play_reply = reply
            status, doc = self.play()
            self.assertEqual((status, doc["ok"], doc["error"]), (200, False, "unreachable"), repr(reply))

    def test_a_success_line_with_a_failing_exit_code_is_not_a_success(self):
        self.seed()
        self.bridge.play_reply = (1, b'{"ok":true,"device":"x"}')
        self.assertEqual(self.play()[1]["error"], "unreachable")

    def test_a_killed_bridge_is_timeout_and_a_crash_to_start_is_unreachable(self):
        self.seed()
        self.bridge.play_error = subprocess.TimeoutExpired(["x"], 45)
        self.assertEqual(self.play()[1]["error"], "timeout")
        self.bridge.play_error = FileNotFoundError("nice")
        self.assertEqual(self.play()[1]["error"], "unreachable")
        self.bridge.play_error = None
        self.assertTrue(self.play()[1]["ok"])      # and the lock was released both times

    def test_the_log_names_the_device_but_never_the_url_or_the_pairing_file(self):
        self.seed()
        self.play()
        self.play(id="AA:BB:CC:DD:EE:FF")
        text = "\n".join(self.logs)
        self.assertIn(LIVING["id"], text)
        self.assertNotIn("/media/", text)
        self.assertNotIn("pyatv.conf", text)
        self.assertNotIn(self.tmp, text)


class PhaseLog(Base):
    """The bridge's phase line becomes one log line per play (issue #108)."""
    LINE = b'{"phases":{"import":10.93,"find":4.61,"connect":2.14,"apps":1.2,"wake":0.0,"launch":0.42}}\n'

    def setUp(self):
        super().setUp()
        self.seed()

    def play_logged(self, **kw):
        self.logs.clear()
        status, doc = self.play(**kw)
        return status, doc, [m for m in self.logs if m.startswith("atv: play")]

    def test_a_play_logs_one_line_with_the_total_and_every_phase(self):
        self.bridge.play_err = self.LINE
        self.bridge.on_play = lambda: setattr(self.clock, "t", self.clock.t + 19.3)
        status, doc, lines = self.play_logged()
        self.assertEqual((status, doc["ok"]), (200, True))
        self.assertEqual(lines, ["atv: play sent to %s in 19.3 s (import 10.9, find 4.6, connect 2.1, apps 1.2, wake 0.0, launch 0.4)"
                                 % LIVING["id"]])

    def test_a_refusal_logs_the_split_up_to_where_it_stopped(self):
        self.bridge.play_reply = (1, b'{"ok":false,"error":"infuse_missing","message":"x"}\n')
        self.bridge.play_err = b'{"phases":{"import":11.0,"find":4.2,"connect":2.0,"apps":1.1}}\n'
        self.bridge.on_play = lambda: setattr(self.clock, "t", self.clock.t + 18.5)
        status, doc, lines = self.play_logged()
        self.assertEqual(doc["error"], "infuse_missing")
        self.assertEqual(lines, ["atv: play to %s refused: infuse_missing (exit 1) after 18.5 s (import 11.0, find 4.2, connect 2.0, apps 1.1)"
                                 % LIVING["id"]])

    def test_a_warm_play_says_warm(self):
        self.bridge.play_err = b'{"phases":{"find":4.2,"connect":2.0},"warm":true}\n'
        _s, _d, lines = self.play_logged()
        self.assertTrue(lines[0].endswith("(find 4.2, connect 2.0, warm)"), lines)

    def test_no_phase_line_means_the_old_log_line_with_the_total(self):
        _s, _d, lines = self.play_logged()
        self.assertEqual(lines, ["atv: play sent to %s in 0.0 s" % LIVING["id"]])

    def test_only_the_six_phase_names_with_plain_numbers_reach_the_log(self):
        hostile = (b'Traceback: http://192.168.68.54/media/x.mp4 /srv/state/pyatv.conf\n'
                   b'{"phases":{"import":1.5,"find":"http://192.168.68.54/media/x","connect":true,"apps":-3,"wake":1e999,'
                   b'"launch":2.5,"secret":"abc","url":"http://x"},"warm":"yes"}\n')
        self.bridge.play_err = hostile
        _s, _d, lines = self.play_logged()
        self.assertEqual(lines, ["atv: play sent to %s in 0.0 s (import 1.5, launch 2.5)" % LIVING["id"]])
        for private in ("192.168", "/media/", "pyatv.conf", "secret", "http"):
            self.assertNotIn(private, lines[0])

    def test_a_broken_or_foreign_stderr_is_ignored_not_fatal(self):
        for junk in (b"", b"\xff\xfe not json\n", b"[1,2]\n", b'{"phases":[1]}\n', b'{"phases":null}\n', b"x" * 100000):
            self.bridge.play_err = junk
            status, doc, lines = self.play_logged()
            self.assertEqual((status, doc["ok"]), (200, True), junk[:20])
            self.assertEqual(lines, ["atv: play sent to %s in 0.0 s" % LIVING["id"]], junk[:20])

    def test_the_last_phase_line_wins_when_the_child_printed_more_than_one(self):
        self.bridge.play_err = b'{"phases":{"import":1.0}}\n{"phases":{"import":2.0,"find":3.0}}\n'
        _s, _d, lines = self.play_logged()
        self.assertTrue(lines[0].endswith("(import 2.0, find 3.0)"), lines)

    def test_the_real_runner_hands_back_the_end_of_stderr_for_a_play_and_drops_it_for_a_scan(self):
        child = os.path.join(self.tmp, "child.py")
        with open(child, "w") as fh:
            fh.write("import sys\n"
                     "sys.stdout.write('{}')\n"
                     "sys.stderr.write('x' * 9000 + chr(10) + '{\"phases\": {\"find\": 1.5}}' + chr(10))\n")
        rc, out, err = S.atv_run_bridge([sys.executable, "-I", child], 10, stderr=True)
        self.assertEqual((rc, out), (0, b"{}"))
        self.assertLessEqual(len(err), S.ATV_STDERR_KEEP)
        self.assertEqual(S.atv_phases(err), ({"find": 1.5}, False))
        self.assertEqual(S.atv_run_bridge([sys.executable, "-I", child], 10)[2], b"")


class FakeWarm:
    """Stands in for S.AtvWarm: the same methods, no process (issue #108)."""

    def __init__(self, argv):
        self.argv = argv
        self.ready = threading.Event()
        self.gone = threading.Event()
        self.killed = 0
        self.keepalives = 0
        self.keepalive_ok = True
        self.requests = []
        self.play_error = None
        self.answer = (0, b'{"ok":true,"device":"Living Room"}\n',
                       b'{"phases":{"find":0.1,"connect":0.3,"apps":0.1,"wake":0.0,"launch":0.4},"warm":true}\n')

    def alive(self):
        return not self.gone.is_set()

    def is_ready(self):
        return self.ready.is_set() and self.alive()

    def wait_ready(self, timeout):
        end = time.monotonic() + timeout
        while not self.is_ready() and self.alive() and time.monotonic() < end:
            time.sleep(0.005)
        return self.is_ready()

    def wait_exit(self):
        self.gone.wait()

    def keepalive(self):
        self.keepalives += 1
        return self.keepalive_ok and self.alive()

    def play(self, request, timeout):
        if not self.is_ready():
            raise S.AtvWarmUnavailable()
        self.requests.append(request)
        if self.play_error:
            raise self.play_error
        self.gone.set()
        return self.answer

    def kill(self):
        self.killed += 1
        self.gone.set()


class WarmFactory:
    def __init__(self):
        self.children = []
        self.fail = None

    def __call__(self, argv):
        if self.fail:
            raise self.fail
        child = FakeWarm(argv)
        self.children.append(child)
        return child


def until(cond, what="condition", timeout=5.0):
    end = time.monotonic() + timeout
    while not cond():
        if time.monotonic() > end:
            raise AssertionError("never became true: " + what)
        time.sleep(0.005)


class WarmLauncher(Base):
    """The warm launcher in the service: started by a list request, used once by a play (issue #108)."""

    def setUp(self):
        super().setUp()
        self.pairing = os.path.join(self.tmp, "pyatv.conf")
        with open(self.pairing, "w") as fh:
            fh.write("{}")
        self.factory = WarmFactory()
        self.make_hub()

    def make_hub(self, **over):
        kw = dict(media_root=self.media, python=sys.executable, bridge="/opt/kidsmedia/tools/atv_bridge.py", storage=self.pairing,
                  lock_path=os.path.join(self.tmp, "atv.lock"), runner=self.bridge, route_src=lambda addr: BOX, clock=self.clock,
                  wall=self.wall, log=self.logs.append, warm_factory=self.factory, warm_ready_s=5)
        kw.update(over)
        self.hub = S.AtvHub(**kw)
        self.addCleanup(self.hub.close)
        self.addCleanup(self.hub.wait_idle, 5)

    def start_child(self, ready=True):
        """Seed the list (the first list request starts the launcher) and return the one child."""
        self.seed()
        self.assertEqual(len(self.factory.children), 1)
        child = self.factory.children[0]
        if ready:
            child.ready.set()
            until(lambda: any("warm launcher ready" in m for m in self.logs), "the ready log line")
        return child

    def cold_plays(self):
        return len(self.bridge.plays())

    def test_the_first_list_request_starts_one_warm_launcher_with_the_warm_command(self):
        child = self.start_child()
        self.assertEqual(child.argv, ["nice", "-n", "19", sys.executable, "-I", "/opt/kidsmedia/tools/atv_bridge.py", "warm"])
        self.assertIn("atv: warm launcher ready in 0.0 s", self.logs)

    def test_two_list_requests_in_a_row_start_one_launcher_and_the_next_one_is_a_keepalive(self):
        self.hub.devices()
        self.hub.devices()
        self.assertTrue(self.hub.wait_idle(5))
        self.assertEqual(len(self.factory.children), 1)
        child = self.factory.children[0]
        before = child.keepalives
        self.hub.devices()
        self.assertEqual((len(self.factory.children), child.keepalives), (1, before + 1))

    def test_nothing_starts_without_the_helper_or_the_pairing_file_or_when_switched_off(self):
        for over in (dict(python="/nonexistent/python"), dict(storage=os.path.join(self.tmp, "gone.conf")), dict(warm=False)):
            self.make_hub(**over)
            self.hub.devices()
            self.hub.wait_idle(5)
        self.assertEqual(self.factory.children, [])

    def test_a_launcher_that_cannot_start_is_logged_and_tried_again_on_the_next_request(self):
        self.factory.fail = FileNotFoundError("no such file: /srv/state/secret")
        self.hub.devices()
        self.hub.wait_idle(5)
        until(lambda: "atv: warm launcher could not start: FileNotFoundError" in self.logs, "the log line")
        self.assertNotIn("secret", "\n".join(self.logs))
        self.factory.fail = None
        self.hub.devices()
        self.hub.wait_idle(5)
        self.assertEqual(len(self.factory.children), 1)

    def test_a_play_uses_the_ready_launcher_once_and_logs_that_it_was_warm(self):
        child = self.start_child()
        self.logs.clear()
        status, doc = self.play()
        self.assertEqual((status, doc), (200, {"ok": True, "device": "Living Room"}))
        self.assertEqual(self.cold_plays(), 0)
        self.assertEqual(child.requests, [{"id": LIVING["id"], "address": LIVING["address"], "position": 12.5,
                                           "url": "http://192.168.68.54/media/Movies/Up/Up%20%281080p%20HD%29.mp4",
                                           "storage": self.pairing}])
        self.assertEqual([m for m in self.logs if m.startswith("atv: play")],
                         ["atv: play sent to %s in 0.0 s (find 0.1, connect 0.3, apps 0.1, wake 0.0, launch 0.4, warm)" % LIVING["id"]])
        self.assertIsNone(self.hub._warm)
        self.play()                                             # the launcher is used up: the next play is the ordinary one
        self.assertEqual(self.cold_plays(), 1)
        self.assertEqual(len(child.requests), 1)

    def test_a_play_while_the_launcher_is_still_importing_ends_it_and_plays_the_ordinary_way(self):
        child = self.start_child(ready=False)
        status, doc = self.play()
        self.assertEqual((status, doc["ok"]), (200, True))
        self.assertEqual((child.killed >= 1, child.requests, self.cold_plays()), (True, [], 1))
        self.assertEqual(self.bridge.plays()[0][0][:7], ["nice", "-n", "19", sys.executable, "-I", "/opt/kidsmedia/tools/atv_bridge.py", "play"])

    def test_a_launcher_that_died_is_ended_and_the_play_is_the_ordinary_one(self):
        child = self.start_child()
        child.gone.set()
        until(lambda: self.hub._warm is None, "the dead launcher is forgotten")
        status, doc = self.play()
        self.assertEqual((status, doc["ok"], self.cold_plays(), child.requests), (200, True, 1, []))

    def test_a_launcher_that_cannot_take_the_request_falls_back_to_the_ordinary_play_and_is_ended(self):
        child = self.start_child()
        child.play_error = S.AtvWarmUnavailable()
        status, doc = self.play()
        self.assertEqual((status, doc["ok"], self.cold_plays(), child.killed >= 1), (200, True, 1, True))
        self.assertIn("atv: warm launcher could not take the play, playing the ordinary way", self.logs)

    def test_a_launcher_that_does_not_answer_in_time_is_timeout_with_no_second_try_and_the_lock_is_free(self):
        child = self.start_child()
        child.play_error = subprocess.TimeoutExpired("warm", 45)
        status, doc = self.play()
        self.assertEqual((status, doc["error"], self.cold_plays()), (200, "timeout", 0))
        self.assertTrue(self.play()[1]["ok"])                    # the lock was released; this one is the ordinary play

    def test_a_refusal_from_the_launcher_is_the_answer_and_nothing_is_tried_twice(self):
        child = self.start_child()
        child.answer = (1, b'{"ok":false,"error":"infuse_missing","message":"x"}\n', b'{"phases":{"find":0.1,"connect":0.3,"apps":0.1},"warm":true}\n')
        self.logs.clear()
        status, doc = self.play()
        self.assertEqual((status, doc["error"], self.cold_plays()), (200, "infuse_missing", 0))
        self.assertIn("atv: play to %s refused: infuse_missing (exit 1) after 0.0 s (find 0.1, connect 0.3, apps 0.1, warm)" % LIVING["id"], self.logs)

    def test_a_request_the_service_refuses_leaves_the_launcher_alone(self):
        child = self.start_child()
        self.assertEqual(self.play(path="Movies/Up/film.mkv")[1]["error"], "bad_request")
        self.assertEqual(self.play(id="AA:BB:CC:DD:EE:FF")[1]["error"], "not_found")
        self.assertEqual((child.killed, child.requests, self.hub._warm is child, child.is_ready()), (0, [], True, True))

    def test_a_play_that_is_busy_leaves_the_launcher_alone(self):
        child = self.start_child()
        fd = os.open(os.path.join(self.tmp, "atv.lock"), os.O_RDWR | os.O_CREAT, 0o600)
        self.addCleanup(os.close, fd)
        fcntl.flock(fd, fcntl.LOCK_EX | fcntl.LOCK_NB)
        self.assertEqual(self.play()[1]["error"], "busy")
        self.assertEqual((child.killed, child.requests, self.hub._warm is child), (0, [], True))

    def test_a_play_stops_a_scan_in_flight_and_a_launcher_that_is_not_ready_and_plays_the_ordinary_way(self):
        self.seed()
        child = self.factory.children[0]
        self.clock.t += 60
        self.bridge.hold = threading.Event()
        self.bridge.started.clear()
        self.hub.devices(refresh=True)
        self.assertTrue(self.bridge.started.wait(5))
        status, doc = self.play()
        self.assertEqual((status, doc["ok"]), (200, True))
        self.assertTrue(self.hub.wait_idle(5))
        self.assertIn("atv: scan stopped for a play request", self.logs)
        self.assertEqual((child.killed >= 1, self.cold_plays()), (True, 1))

    def test_no_launcher_starts_while_a_play_runs(self):
        self.hub.warm_enabled = False
        self.seed()
        self.hub.warm_enabled = True
        self.bridge.on_play = lambda: self.hub.devices()         # the page asks for the list during the play
        self.assertTrue(self.play()[1]["ok"])
        self.hub.wait_idle(5)
        self.assertEqual(self.factory.children, [])
        self.bridge.on_play = None
        self.hub.devices()                                       # after the play, the next list request starts one again
        self.hub.wait_idle(5)
        self.assertEqual(len(self.factory.children), 1)

    def test_a_launcher_that_leaves_on_its_own_is_forgotten_and_the_next_list_request_starts_a_new_one(self):
        child = self.start_child()
        child.gone.set()                                         # the 45 s idle limit ended it
        until(lambda: "atv: warm launcher left unused" in self.logs, "the idle log line")
        self.assertIsNone(self.hub._warm)
        self.hub.devices()
        self.hub.wait_idle(5)
        self.assertEqual(len(self.factory.children), 2)

    def test_a_launcher_that_never_says_ready_is_killed_at_the_deadline_and_replaced_later(self):
        self.make_hub(warm_ready_s=0.2)
        child = self.start_child(ready=False)
        until(lambda: child.killed == 1, "the hung launcher is killed")
        self.assertIn("atv: warm launcher not ready after 0 s, killed", self.logs)
        self.assertIsNone(self.hub._warm)
        self.hub.devices()
        self.hub.wait_idle(5)
        self.assertEqual(len(self.factory.children), 2)

    def test_a_launcher_the_keepalive_cannot_reach_is_replaced_on_that_request(self):
        child = self.start_child()
        child.keepalive_ok = False
        self.hub.devices()
        self.hub.wait_idle(5)
        until(lambda: child.killed >= 1, "the unreachable launcher is ended")
        self.assertEqual(len(self.factory.children), 2)
        self.assertIs(self.hub._warm, self.factory.children[1])

    def test_stopping_the_service_ends_the_launcher_and_starts_no_other(self):
        child = self.start_child()
        self.hub.close()
        self.assertEqual((child.killed >= 1, self.hub._warm), (True, None))
        self.hub.devices()
        self.hub.wait_idle(5)
        self.assertEqual(len(self.factory.children), 1)

    def test_the_log_lines_about_the_launcher_never_hold_an_address_a_url_or_a_path(self):
        self.start_child()
        self.play()
        text = "\n".join(self.logs)
        for private in (LIVING["address"], "/media/", "pyatv.conf", self.tmp, BOX):
            self.assertNotIn(private, text)


class WarmProcess(unittest.TestCase):
    """S.AtvWarm against a small stand-in program that speaks the warm launcher's protocol (no pyatv, no network)."""
    STUB = (
        "import json, sys, time\n"
        "mode = sys.argv[1]\n"
        "if mode == 'silent':\n"
        "    time.sleep(60)\n"
        "print(json.dumps({'ready': True, 'import': 1.5}), flush=True)\n"
        "if mode == 'die':\n"
        "    sys.exit(3)\n"
        "if mode == 'hang':\n"
        "    sys.stdin.readline(); time.sleep(60)\n"
        "for line in sys.stdin:\n"
        "    if line.strip():\n"
        "        req = json.loads(line)\n"
        "        sys.stderr.write(json.dumps({'phases': {'find': 0.1}, 'warm': True}) + '\\n'); sys.stderr.flush()\n"
        "        print(json.dumps({'ok': True, 'device': req['id']}), flush=True)\n"
        "        break\n")

    def setUp(self):
        self.tmp = tempfile.mkdtemp(prefix="kidsatv-warm-")
        self.addCleanup(shutil.rmtree, self.tmp, True)
        self.stub = os.path.join(self.tmp, "stub.py")
        with open(self.stub, "w") as fh:
            fh.write(self.STUB)

    def child(self, mode):
        c = S.AtvWarm([sys.executable, "-I", self.stub, mode])
        self.addCleanup(c.kill)
        return c

    def test_ready_then_one_request_gives_the_answer_the_phase_line_and_an_exit(self):
        c = self.child("ok")
        self.assertTrue(c.wait_ready(10))
        self.assertEqual(c.import_s, 1.5)
        self.assertTrue(c.keepalive())
        rc, out, err = c.play({"id": "7E:B5:15:82:42:13"}, 10)
        self.assertEqual((rc, json.loads(out)), (0, {"ok": True, "device": "7E:B5:15:82:42:13"}))
        self.assertEqual(S.atv_phases(err), ({"find": 0.1}, True))
        self.assertFalse(c.alive())

    def test_a_child_that_never_says_ready_is_not_ready_and_can_be_killed(self):
        c = self.child("silent")
        self.assertFalse(c.wait_ready(0.3))
        self.assertTrue(c.alive())
        with self.assertRaises(S.AtvWarmUnavailable):
            c.play({}, 1)
        c.kill()
        self.assertFalse(c.alive())

    def test_a_child_that_died_cannot_take_a_request_or_a_keepalive(self):
        c = self.child("die")
        c.wait_exit()
        with self.assertRaises(S.AtvWarmUnavailable):
            c.play({}, 1)
        self.assertFalse(c.keepalive())

    def test_a_child_that_takes_the_request_and_hangs_is_killed_at_the_timeout(self):
        c = self.child("hang")
        self.assertTrue(c.wait_ready(10))
        t0 = time.monotonic()
        with self.assertRaises(subprocess.TimeoutExpired):
            c.play({"id": "x"}, 0.5)
        self.assertLess(time.monotonic() - t0, 5)
        self.assertFalse(c.alive())

    def test_the_process_is_started_as_a_list_with_close_fds_its_own_session_and_the_clean_environment(self):
        seen = {}

        class Proc:
            stdin, stdout, stderr = io.BytesIO(), io.BytesIO(b""), io.BytesIO(b"")
            pid = 1

            def wait(self, timeout=None):
                return 0

            def poll(self):
                return 0

        def popen(argv, **kw):
            seen.update(kw, argv=argv)
            return Proc()

        S.AtvWarm(["nice", "-n", "19", "python", "-I", "bridge", "warm"], popen=popen)
        self.assertIsInstance(seen["argv"], list)
        self.assertEqual((seen["shell"], seen["close_fds"], seen["start_new_session"], seen["env"]), (False, True, True, S.ATV_ENV))
        self.assertEqual((seen["stdin"], seen["stdout"], seen["stderr"]), (subprocess.PIPE,) * 3)


class BusyLock(Base):
    def test_a_second_launch_while_one_runs_is_busy(self):
        self.seed()
        inside, release = threading.Event(), threading.Event()
        self.bridge.on_play = lambda: (inside.set(), release.wait(5))
        first = []
        t = threading.Thread(target=lambda: first.append(self.play()))
        t.start()
        self.assertTrue(inside.wait(5))
        status, doc = self.play()
        self.assertEqual((status, doc["ok"], doc["error"]), (200, False, "busy"))
        self.assertEqual(len(self.bridge.plays()), 1)
        release.set()
        t.join(5)
        self.assertEqual(first[0][1], {"ok": True, "device": "Living Room"})
        self.bridge.on_play = None
        self.assertTrue(self.play()[1]["ok"])      # free again

    def test_the_lock_is_held_by_flock_on_the_lock_file(self):
        self.seed()
        fd = os.open(self.hub.lock_path, os.O_RDWR | os.O_CREAT, 0o600)
        self.addCleanup(os.close, fd)
        fcntl.flock(fd, fcntl.LOCK_EX | fcntl.LOCK_NB)      # another process holds it
        self.assertEqual(self.play()[1]["error"], "busy")
        self.assertEqual(self.bridge.plays(), [])
        fcntl.flock(fd, fcntl.LOCK_UN)
        self.assertTrue(self.play()[1]["ok"])

    def test_an_unusable_lock_file_refuses_instead_of_launching(self):
        self.seed()
        self.hub.lock_path = os.path.join(self.tmp, "no-such-dir", "atv.lock")
        self.assertEqual(self.play()[1]["error"], "unreachable")
        self.assertEqual(self.bridge.plays(), [])


STUB = r'''
import fcntl, json, os, sys, time
LOCK, RESULT, STRAGGLER = %(lock)r, %(result)r, %(straggler)r
st = os.stat(LOCK)
leaked = []
for fd in range(3, 1024):
    try:
        s = os.fstat(fd)
    except OSError:
        continue
    if (s.st_dev, s.st_ino) == (st.st_dev, st.st_ino):
        leaked.append(fd)
with open(RESULT, "w") as fh:
    json.dump({"leaked": leaked, "argv": sys.argv[1:]}, fh)
if STRAGGLER:
    pid = os.fork()
    if pid == 0:                      # a long-lived child, detached from stdio like a daemon
        for n in (0, 1, 2):
            os.close(n)
        os.open(os.devnull, os.O_RDWR); os.dup2(0, 1); os.dup2(0, 2)
        time.sleep(3)
        os._exit(0)
    with open(STRAGGLER, "w") as fh:
        fh.write(str(pid))
print(json.dumps({"ok": True, "device": "stub"}))
'''


class Descriptors(Base):
    """The lock bug in home-control docs/thx-clip.md: a long-lived child inherited the lock's descriptor."""

    def setUp(self):
        super().setUp()
        self.result = os.path.join(self.tmp, "result.json")
        self.straggler = os.path.join(self.tmp, "straggler.pid")
        self.script = os.path.join(self.tmp, "stub_bridge.py")
        self.write_stub(straggler=False)
        self.hub.runner = S.atv_run_bridge          # the real runner, a stub program in place of the bridge
        self.hub.bridge = self.script
        self.hub.python = sys.executable
        self.hub._devices = [dict(LIVING)]
        self.addCleanup(self.reap)

    def write_stub(self, straggler):
        with open(self.script, "w") as fh:
            fh.write(STUB % {"lock": self.hub.lock_path, "result": self.result,
                             "straggler": self.straggler if straggler else ""})

    def reap(self):
        try:
            with open(self.straggler) as fh:
                os.kill(int(fh.read()), signal.SIGKILL)
        except (OSError, ValueError):
            pass

    def test_the_probe_can_see_a_leak(self):
        """Control: the stub does report a descriptor that a child really inherits."""
        fd = os.open(self.hub.lock_path, os.O_RDWR | os.O_CREAT)
        self.addCleanup(os.close, fd)
        subprocess.run([sys.executable, "-I", self.script], pass_fds=[fd], stdout=subprocess.DEVNULL, check=True)
        with open(self.result) as fh:
            self.assertEqual(json.load(fh)["leaked"], [fd])

    def test_the_bridge_child_inherits_no_lock_descriptor(self):
        with mock.patch.object(S, "atv_route_src", return_value=BOX):
            self.hub.route_src = lambda a: BOX
            status, doc = self.play()
        self.assertEqual((status, doc), (200, {"ok": True, "device": "Living Room"}))
        with open(self.result) as fh:
            seen = json.load(fh)
        self.assertEqual(seen["leaked"], [])
        self.assertEqual(seen["argv"][0], "play")

    def test_a_long_lived_grandchild_cannot_hold_the_lock(self):
        self.write_stub(straggler=True)
        self.assertTrue(self.play()[1]["ok"])
        with open(self.straggler) as fh:
            pid = int(fh.read())
        os.kill(pid, 0)                                # the straggler is still alive
        fd = os.open(self.hub.lock_path, os.O_RDWR)
        try:
            fcntl.flock(fd, fcntl.LOCK_EX | fcntl.LOCK_NB)      # and the lock is free
        finally:
            os.close(fd)
        self.assertTrue(self.play()[1]["ok"])

    def test_popen_is_called_with_a_list_close_fds_and_its_own_session(self):
        with mock.patch.object(S.subprocess, "Popen") as popen:
            popen.return_value.communicate.return_value = (b"{}", None)
            popen.return_value.returncode = 0
            S.atv_run_bridge(["nice", "-n", "19", "x"], 5)
        args, kw = popen.call_args
        self.assertIsInstance(args[0], list)
        self.assertIs(kw.get("shell"), False)
        self.assertIs(kw.get("close_fds"), True)
        self.assertIs(kw.get("start_new_session"), True)
        self.assertEqual(kw.get("env"), S.ATV_ENV)

    def test_a_runaway_bridge_is_killed_at_the_timeout(self):
        sleeper = os.path.join(self.tmp, "sleeper.py")
        with open(sleeper, "w") as fh:
            fh.write("import time\ntime.sleep(60)\n")
        t0 = time.monotonic()
        with self.assertRaises(subprocess.TimeoutExpired):
            S.atv_run_bridge([sys.executable, "-I", sleeper], 1)
        self.assertLess(time.monotonic() - t0, 10)


class SourceHygiene(unittest.TestCase):
    def test_no_shell_true_and_no_os_system_anywhere_in_the_service(self):
        with open(os.path.join(HERE, "state_service.py"), encoding="utf-8") as fh:
            src = fh.read()
        self.assertNotIn("shell=True", src)
        self.assertNotIn("os.system", src)
        self.assertNotIn("os.popen", src)

    def test_the_service_never_reads_the_pairing_file(self):
        with open(os.path.join(HERE, "state_service.py"), encoding="utf-8") as fh:
            src = fh.read()
        # Every use of the path is one of: the assignment, an argument or request field handed to the bridge, or a stat (os.path.exists,
        # for the warm launcher: no launcher is started when the file is gone). Nothing opens, reads or copies it.
        uses = [line.strip() for line in src.splitlines() if "self.storage" in line]
        self.assertEqual(len(uses), 5, uses)
        self.assertEqual(sum("os.path.exists(self.storage)" in u for u in uses), 1)
        self.assertEqual(sum(u.startswith("self.storage = storage") for u in uses), 1)
        self.assertEqual(sum('"--storage", self.storage' in u for u in uses), 2)
        self.assertEqual(sum(u == '"storage": self.storage}' for u in uses), 1)
        self.assertNotRegex(src, r"open\([^)]*storage")


class Cache(Base):
    def test_the_first_ask_returns_at_once_and_starts_one_scan(self):
        self.bridge.hold = threading.Event()
        doc = self.hub.devices()
        self.assertEqual(doc, {"ok": True, "scanning": True, "scanned_at": None, "devices": []})
        self.assertTrue(self.bridge.started.wait(5))
        self.bridge.hold.set()
        self.assertTrue(self.hub.wait_idle(5))
        doc = self.hub.devices()
        self.assertEqual((doc["scanning"], doc["scanned_at"], doc["devices"]), (False, "2027-01-15T08:00:00Z", [LIVING, BASEMENT]))
        self.assertEqual(len(self.bridge.scans()), 1)

    def test_a_fresh_cache_answers_without_a_scan_until_120_seconds_pass(self):
        self.seed()
        for dt in (1, 60, 119):
            self.clock.t += dt - (self.clock.t - 1000.0)
            self.assertFalse(self.hub.devices()["scanning"])
        self.assertEqual(len(self.bridge.scans()), 1)
        self.clock.t = 1000.0 + S.ATV_CACHE_S
        self.bridge.hold = threading.Event()
        doc = self.hub.devices()
        self.assertTrue(doc["scanning"])
        self.assertEqual(doc["devices"], [LIVING, BASEMENT])        # the stale list is served while it refreshes
        self.bridge.hold.set()
        self.assertTrue(self.hub.wait_idle(5))
        self.assertEqual(len(self.bridge.scans()), 2)

    def test_refresh_within_20_seconds_of_a_finished_scan_returns_the_cache(self):
        self.seed()
        self.clock.t += S.ATV_REFRESH_MIN_S - 1
        for _ in range(3):
            doc = self.hub.devices(refresh=True)
            self.assertEqual((doc["scanning"], doc["devices"]), (False, [LIVING, BASEMENT]))
        self.assertEqual(len(self.bridge.scans()), 1)

    def test_refresh_starts_a_scan_even_when_the_cache_is_fresh(self):
        self.seed()
        self.clock.t += S.ATV_REFRESH_MIN_S
        self.bridge.hold = threading.Event()
        self.assertTrue(self.hub.devices(refresh=True)["scanning"])
        self.bridge.hold.set()
        self.hub.wait_idle(5)
        self.assertEqual(len(self.bridge.scans()), 2)

    def test_never_two_scans_at_once(self):
        self.bridge.hold = threading.Event()
        for _ in range(5):
            self.assertTrue(self.hub.devices(refresh=True)["scanning"])
        self.assertTrue(self.bridge.started.wait(5))
        self.bridge.hold.set()
        self.hub.wait_idle(5)
        self.assertEqual(len(self.bridge.scans()), 1)

    def test_a_scan_runs_niced_with_a_hard_timeout_and_a_list_argv(self):
        self.seed()
        argv, timeout = self.bridge.scans()[0]
        self.assertEqual(argv, ["nice", "-n", "19", sys.executable, "-I", "/opt/kidsmedia/tools/atv_bridge.py", "scan",
                                "--json", "--storage", "/srv/state/pyatv.conf"])
        self.assertEqual(timeout, S.ATV_SCAN_TIMEOUT_S)

    def test_a_failed_scan_keeps_the_old_list_and_does_not_retry_for_120_seconds(self):
        self.seed()
        self.bridge.scan_error = subprocess.TimeoutExpired(["x"], 40)
        self.clock.t += S.ATV_REFRESH_MIN_S
        self.assertTrue(self.hub.devices(refresh=True)["scanning"])
        self.hub.wait_idle(5)
        doc = self.hub.devices()
        self.assertEqual((doc["scanning"], doc["devices"], doc["scanned_at"]), (False, [LIVING, BASEMENT], "2027-01-15T08:00:00Z"))
        self.assertEqual(len(self.bridge.scans()), 2)           # no scan storm after a failure
        self.assertIn("atv: scan killed after 40 s", self.logs)

    def test_a_bridge_crash_or_garbage_leaves_an_empty_list_and_no_stuck_flag(self):
        for err, out in ((FileNotFoundError("nice"), None), (None, "garbage")):
            self.bridge.scan_error = err
            if out:
                self.bridge.scan_doc = out
            self.hub.devices(refresh=True)
            self.assertTrue(self.hub.wait_idle(5))
            self.assertFalse(self.hub.devices()["scanning"])
            self.assertEqual(self.hub.devices()["devices"], [])

    def test_a_missing_helper_means_no_scan_process_at_all(self):
        self.hub.python = os.path.join(self.tmp, "no-venv", "python")
        self.hub.devices()
        self.assertTrue(self.hub.wait_idle(5))
        self.assertEqual(self.bridge.calls, [])

    def test_devices_from_the_bridge_are_cleaned(self):
        self.bridge.scan_doc = {"ok": True, "devices": [
            dict(LIVING, name="Living\x00 Room\x1b[31m"),
            dict(BASEMENT, ready="yes", reason="whatever"),
            dict(LIVING, id="-rf", name="bad id"),
            dict(LIVING, id="AA:BB:CC:DD:EE:FF", address="kidsmedia.local"),
            dict(LIVING, id="AA:BB:CC:DD:EE:01", address="::1"),
            "junk", None, 5, {"id": 5},
        ] + [dict(LIVING, id="AA:BB:CC:DD:%02X:00" % i, name="Many %d" % i) for i in range(30)]}
        self.seed()
        devices = self.hub.devices()["devices"]
        self.assertEqual(len(devices), S.ATV_MAX_DEVICES)
        self.assertEqual(devices[0]["name"], "Living Room[31m")      # control characters are dropped
        self.assertEqual((devices[1]["ready"], devices[1]["reason"]), (False, "not_paired"))
        self.assertNotIn("-rf", [d["id"] for d in devices])
        self.assertNotIn("kidsmedia.local", [d["address"] for d in devices])
        for d in devices:
            self.assertEqual(set(d), {"id", "name", "model", "address", "ready", "reason"})
            self.assertEqual(d["reason"], None if d["ready"] else "not_paired")

    def test_a_play_request_stops_a_scan_in_flight_and_the_old_list_stays(self):
        self.seed()
        self.clock.t += S.ATV_REFRESH_MIN_S
        self.bridge.hold = threading.Event()
        self.bridge.started.clear()
        self.assertTrue(self.hub.devices(refresh=True)["scanning"])
        self.assertTrue(self.bridge.started.wait(5))
        self.assertTrue(self.play()[1]["ok"])
        self.assertTrue(self.hub.wait_idle(5))
        self.assertIn("atv: scan stopped for a play request", self.logs)
        self.assertEqual(self.hub.devices()["devices"], [LIVING, BASEMENT])


class Http(Base):
    def setUp(self):
        super().setUp()
        root = os.path.join(self.tmp, "kidsmedia")
        os.mkdir(root)
        self.store = S.Store(root, clock_ms=lambda: 1_800_000_000_000, log=quiet)
        self.server = S.make_server(self.store, "127.0.0.1", 0, atv=self.hub)
        self.port = self.server.server_address[1]
        threading.Thread(target=self.server.serve_forever, daemon=True).start()
        self.addCleanup(self.stop)

    def stop(self):
        self.server.shutdown()
        self.server.server_close()

    def call(self, method, path, body=None, headers=None, raw=None):
        c = http.client.HTTPConnection("127.0.0.1", self.port, timeout=10)
        data = raw if raw is not None else (None if body is None else json.dumps(body).encode())
        c.request(method, path, body=data, headers=headers or {})
        r = c.getresponse()
        payload = r.read()
        c.close()
        return r.status, json.loads(payload.decode()), r

    def test_devices_answers_at_once_in_the_contract_shape_while_a_scan_runs(self):
        self.bridge.hold = threading.Event()
        t0 = time.monotonic()
        status, doc, r = self.call("GET", "/state/v1/atv/devices")
        self.assertLess(time.monotonic() - t0, 2)
        self.assertEqual((status, doc), (200, {"ok": True, "scanning": True, "scanned_at": None, "devices": []}))
        self.assertEqual(r.getheader("Cache-Control"), "no-store")
        self.assertTrue(self.bridge.started.wait(5))
        self.assertEqual(self.call("GET", "/state/v1/health")[0], 200)       # the scan blocks no other endpoint
        self.assertEqual(self.call("GET", "/state/v1/profiles")[0], 200)
        status, doc, _ = self.call("GET", "/v1/atv/devices?refresh=1")        # the nginx-stripped form; already scanning
        self.assertTrue(doc["scanning"])
        self.assertEqual(len(self.bridge.scans()), 1)
        self.bridge.hold.set()
        self.hub.wait_idle(5)
        status, doc, _ = self.call("GET", "/state/v1/atv/devices")
        self.assertEqual((status, doc["scanning"], doc["devices"]), (200, False, [LIVING, BASEMENT]))

    def test_refresh_must_be_exactly_1_and_a_cross_site_page_may_not_ask(self):
        self.seed()
        self.assertEqual(self.call("GET", "/state/v1/atv/devices?refresh=2")[0], 400)
        self.assertEqual(self.call("GET", "/state/v1/atv/devices?refresh=1&refresh=1")[0], 400)
        self.assertEqual(self.call("GET", "/state/v1/atv/devices?refresh=1", headers={"Sec-Fetch-Site": "cross-site"})[0], 403)
        self.assertEqual(self.call("GET", "/state/v1/atv/devices", headers={"Sec-Fetch-Site": "cross-site"})[0], 200)
        self.assertEqual(len(self.bridge.scans()), 1)

    def test_play_over_http_success_and_every_refusal(self):
        self.seed()
        status, doc, r = self.call("POST", "/state/v1/atv/play", {"id": LIVING["id"], "path": FILM, "position": 61.2})
        self.assertEqual((status, doc), (200, {"ok": True, "device": "Living Room"}))
        self.assertEqual(r.getheader("Cache-Control"), "no-store")
        cases = [({"id": "AA:BB:CC:DD:EE:FF", "path": FILM, "position": 0}, 200, "not_found"),
                 ({"id": BASEMENT["id"], "path": FILM, "position": 0}, 200, "not_paired"),
                 ({"id": LIVING["id"], "path": "../x.mp4", "position": 0}, 400, "bad_request"),
                 ({"id": LIVING["id"], "path": FILM, "url": "http://evil/x"}, 400, "bad_request"),
                 ({"id": LIVING["id"], "path": "Movies/nope.mp4"}, 200, "not_found")]
        for body, want_status, want_code in cases:
            status, doc, _ = self.call("POST", "/state/v1/atv/play", body)
            self.assertEqual((status, doc["ok"], doc["error"]), (want_status, False, want_code), body)
            self.assertTrue(doc["message"])
        self.assertEqual(len(self.bridge.plays()), 1)

    def test_play_refuses_cross_origin_writes_bad_json_and_the_wrong_method(self):
        self.seed()
        good = {"id": LIVING["id"], "path": FILM, "position": 0}
        self.assertEqual(self.call("POST", "/state/v1/atv/play", good, headers={"Origin": "http://evil.example"})[0], 403)
        self.assertEqual(self.call("POST", "/state/v1/atv/play", raw=b"{not json")[0], 400)
        self.assertEqual(self.call("POST", "/state/v1/atv/play", raw=b'{"id":"a","id":"b"}')[0], 400)
        self.assertEqual(self.call("POST", "/state/v1/atv/play", raw=b'{"id":"x","path":"y","position":NaN}')[0], 400)
        self.assertEqual(self.call("GET", "/state/v1/atv/play")[0], 405)
        self.assertEqual(self.call("PUT", "/state/v1/atv/play", good)[0], 405)
        self.assertEqual(self.call("POST", "/state/v1/atv/devices", good)[0], 405)
        self.assertEqual(self.call("GET", "/state/v1/atv/other")[0], 404)
        self.assertEqual(self.bridge.plays(), [])
        origin = "http://127.0.0.1:%d" % self.port        # same origin passes
        self.assertEqual(self.call("POST", "/state/v1/atv/play", good, headers={"Origin": origin})[0], 200)

    def test_busy_over_http(self):
        self.seed()
        inside, release = threading.Event(), threading.Event()
        self.bridge.on_play = lambda: (inside.set(), release.wait(5))
        first = []
        t = threading.Thread(target=lambda: first.append(self.call("POST", "/state/v1/atv/play",
                                                                     {"id": LIVING["id"], "path": FILM, "position": 0})))
        t.start()
        self.assertTrue(inside.wait(5))
        status, doc, _ = self.call("POST", "/state/v1/atv/play", {"id": LIVING["id"], "path": FILM, "position": 0})
        self.assertEqual((status, doc["error"]), (200, "busy"))
        self.assertEqual(self.call("GET", "/state/v1/health")[0], 200)       # a long launch blocks nothing else
        release.set()
        t.join(5)
        self.assertTrue(first[0][1]["ok"])

    def test_a_server_built_without_a_hub_gets_a_default_one_beside_the_state(self):
        server = S.make_server(self.store, "127.0.0.1", 0)
        self.addCleanup(server.server_close)
        self.assertEqual(server.atv.lock_path, os.path.join(self.store.root, "atv.lock"))
        self.assertEqual((server.atv.python, server.atv.storage, server.atv.media_root),
                         (S.ATV_DEFAULT_PYTHON, S.ATV_DEFAULT_STORAGE, S.ATV_DEFAULT_MEDIA_ROOT))


if __name__ == "__main__":
    unittest.main()
