#!/usr/bin/env python3
"""Tests for tools/atv_bridge.py. Run: python3 -I tools/test_atv_bridge.py

@pocTriage: committed unittest suite for the Apple TV bridge (issue #105). A stub stands in for pyatv
(patched into atv_bridge._load_pyatv), so no network is opened and no Apple TV is touched.
"""
import asyncio
import io
import json
import os
import signal
import socket
import struct
import subprocess
import sys
import tempfile
import threading
import time
import types
import unittest
from contextlib import redirect_stderr, redirect_stdout
from unittest import mock

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)  # -I drops the script dir from sys.path; add it back on purpose
import atv_bridge as B  # noqa: E402

URL = "http://192.168.68.54/media/Movies/Up/Up%20%281080p%20HD%29.mp4"
SECRET = "SECRET-CREDENTIAL-VALUE-0123456789"


class Err:
    """Stand-ins for pyatv.exceptions (the real classes are not importable on this Mac's test run)."""
    class AuthenticationError(Exception): pass
    class NoCredentialsError(Exception): pass
    class InvalidCredentialsError(Exception): pass
    class NotSupportedError(NotImplementedError): pass
    class ProtocolError(Exception): pass
    class CommandError(Exception): pass
    class ConnectionLostError(Exception): pass
    class OperationTimeoutError(Exception): pass
    class ConnectionFailedError(Exception): pass


class Proto:
    Companion = "Companion"
    AirPlay = "AirPlay"


class Power:
    On = "On"
    Off = "Off"
    Unknown = "Unknown"


class Svc:
    def __init__(self, credentials):
        self.credentials = credentials


class Conf:
    def __init__(self, ident="7E:B5:15:82:42:13", name="Living Room", model="Gen4K", model_str="Apple TV 4K",
                 address="192.168.68.20", creds=SECRET, companion=True):
        self.identifier = ident
        self.all_identifiers = [ident, ident.replace(":", "")]
        self.name = name
        self.address = address
        self.device_info = types.SimpleNamespace(model=types.SimpleNamespace(name=model), model_str=model_str)
        self.services = {Proto.Companion: Svc(creds)} if companion else {}

    def get_service(self, proto):
        return self.services.get(proto)


class Apps:
    def __init__(self, atv):
        self.atv = atv

    async def app_list(self):
        if self.atv.apps_error:
            raise self.atv.apps_error
        return [types.SimpleNamespace(identifier=i, name=i) for i in self.atv.installed]

    async def launch_app(self, link):
        self.atv.launches.append(link)
        if len(self.atv.launches) <= self.atv.refuse_first:
            raise Err.ProtocolError("Open URL failed")


class PowerApi:
    def __init__(self, atv):
        self.atv = atv

    @property
    def power_state(self):
        return self.atv.state

    async def turn_on(self):
        self.atv.woken += 1
        self.atv.state = Power.On


class Atv:
    def __init__(self, installed=(B.INFUSE_BUNDLE_ID, "com.apple.TVMusic"), state=Power.On, refuse_first=0, apps_error=None):
        self.installed = installed
        self.state = state
        self.refuse_first = refuse_first
        self.apps_error = apps_error
        self.launches = []
        self.woken = 0
        self.closed = 0
        self.apps = Apps(self)
        self.power = PowerApi(self)

    def close(self):
        self.closed += 1
        return set()


class FakePyatv:
    """What _load_pyatv returns: (pyatv, exceptions, Protocol, PowerState, FileStorage)."""

    def __init__(self, confs=(), atv=None, connect_error=None, connect_delay=0.0):
        self.confs = list(confs)
        self.atv = atv or Atv()
        self.connect_error = connect_error
        self.connect_delay = connect_delay
        self.scans = []
        self.connects = []
        self.loaded = []
        outer = self

        class FileStorage:
            def __init__(self, filename, loop):
                self.filename = filename

            async def load(self):
                outer.loaded.append(self.filename)

            async def save(self):
                raise AssertionError("the bridge must never save the pairing file")

        async def scan(loop, timeout=5, identifier=None, protocol=None, hosts=None, aiozc=None, storage=None):
            outer.scans.append({"timeout": timeout, "identifier": identifier, "hosts": hosts})
            return [c for c in outer.confs if identifier is None or identifier in c.all_identifiers]

        async def connect(config, loop, **kw):
            outer.connects.append(config.identifier)
            if outer.connect_delay:
                await asyncio.sleep(outer.connect_delay)
            if outer.connect_error:
                raise outer.connect_error
            return outer.atv

        self.module = types.SimpleNamespace(scan=scan, connect=connect)
        self.FileStorage = FileStorage

    def __call__(self):
        return self.module, Err, Proto, Power, self.FileStorage


def run_cli(argv, fake=None):
    """(exit code, the one JSON answer, raw stdout). What the run wrote on stderr is left in run_cli.err (issue #108)."""
    out, err = io.StringIO(), io.StringIO()
    with redirect_stdout(out), redirect_stderr(err):
        if fake is None:
            rc = B.main(argv)
        else:
            with mock.patch.object(B, "_load_pyatv", fake):
                rc = B.main(argv)
    run_cli.err = err.getvalue()
    lines = out.getvalue().splitlines()
    assert len(lines) == 1, lines          # exactly one JSON line, always
    return rc, json.loads(lines[0]), out.getvalue()


run_cli.err = ""


PLAY = ["play", "--id", "7E:B5:15:82:42:13", "--address", "192.168.68.20", "--url", URL, "--position", "123.9",
        "--storage", "/nonexistent/pyatv.conf"]


class Pure(unittest.TestCase):
    def test_deep_link_exact_percent_encoding(self):
        self.assertEqual(
            B.deep_link(URL, 123.9),
            "infuse://x-callback-url/play?url=http%3A%2F%2F192.168.68.54%2Fmedia%2FMovies%2FUp%2F"
            "Up%2520%25281080p%2520HD%2529.mp4&position=123")

    def test_deep_link_position_is_whole_seconds_and_zero_default(self):
        self.assertTrue(B.deep_link(URL, 0).endswith("&position=0"))
        self.assertTrue(B.deep_link(URL, 59.999).endswith("&position=59"))

    def test_deep_link_has_no_unencoded_reserved_character_in_the_url_value(self):
        value = B.deep_link(URL + "?t=1765561234", 5).split("play?url=", 1)[1].split("&position=", 1)[0]
        for ch in ":/?&=#":
            self.assertNotIn(ch, value)

    def test_check_url_accepts_the_services_form(self):
        self.assertEqual(B.check_url(URL), URL)
        self.assertEqual(B.check_url(URL + "?t=1765561234"), URL + "?t=1765561234")

    def test_check_url_refuses_anything_else(self):
        for bad in ["https://192.168.68.54/media/a.mp4", "http://kidsmedia.local/media/a.mp4",
                    "http://192.168.68.54/other/a.mp4", "http://192.168.68.54/media/", "http://192.168.68.54/media/a b.mp4",
                    "http://192.168.68.54/media/../etc/passwd", "http://192.168.68.54/media/%2e%2e/etc/passwd",
                    "http://192.168.68.54/media/a.mp4?x=1", "http://192.168.68.54:8080/media/a.mp4",
                    "http://user@192.168.68.54/media/a.mp4", "http://999.1.1.1/media/a.mp4",
                    "javascript:alert(1)", "http://192.168.68.54/media/a.mp4#x", "", None, 5]:
            with self.assertRaises(B.Refusal, msg=repr(bad)) as cm:
                B.check_url(bad)
            self.assertEqual(cm.exception.code, "bad_request")

    def test_check_position(self):
        self.assertEqual(B.check_position("12.5"), 12.5)
        self.assertEqual(B.check_position("-4"), 0.0)
        for bad in ["nan", "inf", "-inf", "abc", ""]:
            with self.assertRaises(B.Refusal):
                B.check_position(bad)


class Cli(unittest.TestCase):
    def test_bad_arguments_answer_bad_request_without_touching_pyatv(self):
        boom = mock.Mock(side_effect=AssertionError("pyatv must not load"))
        bad_cases = {
            "id": ["play", "--id=-x", "--url", URL],
            "id2": ["play", "--id", "a;b", "--url", URL],
            "url": ["play", "--id", "7EB515824213", "--url", "http://evil.example/x.mp4"],
            "position": ["play", "--id", "7EB515824213", "--url", URL, "--position", "nan"],
            "address": ["play", "--id", "7EB515824213", "--url", URL, "--address", "not-an-ip"],
        }
        bad_cases["unknown"] = ["play", "--id", "7EB515824213", "--url", URL, "--app", "com.evil"]
        bad_cases["no command"] = []
        for name, argv in bad_cases.items():
            with mock.patch.object(B, "_load_pyatv", boom):
                rc, doc, _ = run_cli(argv)
            self.assertEqual((rc, doc["ok"], doc["error"]), (1, False, "bad_request"), name)
        boom.assert_not_called()


class Scan(unittest.TestCase):
    """The pyatv scan: the answer when the scan without pyatv (LeanScan below) cannot give one."""

    def setUp(self):
        p = mock.patch.object(B, "lean_scan", mock.Mock(side_effect=OSError("no network in the tests")))
        p.start()
        self.addCleanup(p.stop)

    def scan(self, fake):
        rc, doc, _ = run_cli(["scan", "--json", "--storage", "/nonexistent/pyatv.conf"], fake)
        self.assertEqual(rc, 0)
        return doc

    def test_lists_only_apple_tvs_with_ready_only_when_credentials_exist(self):
        fake = FakePyatv([
            Conf("46:E4:CE:F7:C7:4A", "Basement Apple TV", "Gen4", "Apple TV 4", "192.168.68.81", creds=None),
            Conf("7E:B5:15:82:42:13", "Projector Apple TV", "AppleTV4KGen2", "Apple TV 4K (gen 2)", "192.168.68.80"),
            Conf("C6:87:B0:6D:BC:5C", "Kids Room", "HomePodMini", "HomePod Mini", "192.168.68.68", companion=False),
            Conf("94:6A:B0:3A:B8:74", "Receiver", "Unknown", "RX-V685", "192.168.68.70", companion=False),
            Conf("32:20:A4:0D:93:AE", "macstudio", "Music", "Music/iTunes", "192.168.68.74", creds=None),
        ])
        doc = self.scan(fake)
        self.assertEqual([d["name"] for d in doc["devices"]], ["Basement Apple TV", "Projector Apple TV"])
        self.assertEqual(doc["devices"][0], {"id": "46:E4:CE:F7:C7:4A", "name": "Basement Apple TV", "model": "Apple TV 4",
                                             "address": "192.168.68.81", "ready": False, "reason": "not_paired"})
        self.assertEqual((doc["devices"][1]["ready"], doc["devices"][1]["reason"]), (True, None))
        self.assertEqual(fake.loaded, ["/nonexistent/pyatv.conf"])

    def test_an_apple_tv_without_companion_is_listed_not_ready(self):
        doc = self.scan(FakePyatv([Conf(model="Gen3", companion=False)]))
        self.assertEqual((doc["devices"][0]["ready"], doc["devices"][0]["reason"]), (False, "not_paired"))

    def test_output_never_contains_a_credential(self):
        fake = FakePyatv([Conf()])
        out = io.StringIO()
        with redirect_stdout(out), mock.patch.object(B, "_load_pyatv", fake):
            B.main(["scan", "--json", "--storage", "/x"])
        self.assertNotIn(SECRET, out.getvalue())

    def test_nothing_found_is_an_empty_list_not_an_error(self):
        self.assertEqual(self.scan(FakePyatv([])), {"ok": True, "devices": []})

    def test_scan_failure_is_one_json_line_with_the_class_name_only(self):
        fake = FakePyatv([])

        async def broken(*a, **k):
            raise OSError("secret detail " + SECRET)
        fake.module.scan = broken
        rc, doc, raw = run_cli(["scan", "--json"], fake)
        self.assertEqual((rc, doc["ok"], doc["error"]), (1, False, "unreachable"))
        self.assertNotIn(SECRET, raw)


class Play(unittest.TestCase):
    """The play with the full pyatv: what runs when the lean play (PlayLean below) cannot tell enough to start."""

    def setUp(self):
        for name in ("RETRY_PAUSE_SECONDS",):
            p = mock.patch.object(B, name, 0)
            p.start()
            self.addCleanup(p.stop)
        p = mock.patch.object(B, "lean_lookup", mock.Mock(return_value=None))
        p.start()
        self.addCleanup(p.stop)

    def play(self, fake, argv=PLAY):
        return run_cli(argv, fake)

    def test_launches_the_exact_deep_link_once_and_closes(self):
        atv = Atv()
        fake = FakePyatv([Conf()], atv)
        rc, doc, raw = self.play(fake)
        self.assertEqual((rc, doc), (0, {"ok": True, "device": "Living Room"}))
        self.assertEqual(atv.launches, [B.deep_link(URL, 123.9)])
        self.assertEqual(atv.closed, 1)
        self.assertEqual(fake.scans[0]["identifier"], "7E:B5:15:82:42:13")
        self.assertEqual(fake.scans[0]["hosts"], ["192.168.68.20"])
        self.assertNotIn(SECRET, raw)

    def test_device_not_in_the_lookup_is_not_found(self):
        rc, doc, _ = self.play(FakePyatv([]))
        self.assertEqual((rc, doc["error"]), (1, "not_found"))

    def test_no_credentials_is_not_paired_and_never_connects(self):
        fake = FakePyatv([Conf(creds=None)])
        _, doc, _ = self.play(fake)
        self.assertEqual(doc["error"], "not_paired")
        self.assertEqual(fake.connects, [])

    def test_no_companion_service_is_not_paired(self):
        _, doc, _ = self.play(FakePyatv([Conf(companion=False)]))
        self.assertEqual(doc["error"], "not_paired")

    def test_apple_tv_rejecting_the_credentials_is_not_paired(self):
        for e in (Err.AuthenticationError("x"), Err.NoCredentialsError("x"), Err.InvalidCredentialsError("x")):
            _, doc, _ = self.play(FakePyatv([Conf()], connect_error=e))
            self.assertEqual(doc["error"], "not_paired", type(e).__name__)

    def test_connection_failure_is_unreachable(self):
        for e in (Err.ConnectionFailedError("x"), OSError("x"), ConnectionRefusedError("x")):
            _, doc, _ = self.play(FakePyatv([Conf()], connect_error=e))
            self.assertEqual(doc["error"], "unreachable", type(e).__name__)

    def test_infuse_not_installed(self):
        atv = Atv(installed=("com.apple.TVMusic",))
        _, doc, _ = self.play(FakePyatv([Conf()], atv))
        self.assertEqual(doc["error"], "infuse_missing")
        self.assertEqual(atv.launches, [])
        self.assertEqual(atv.closed, 1)

    def test_app_list_not_supported_still_tries_the_launch(self):
        atv = Atv(apps_error=Err.NotSupportedError("x"))
        rc, doc, _ = self.play(FakePyatv([Conf()], atv))
        self.assertEqual((rc, doc["ok"]), (0, True))
        self.assertEqual(len(atv.launches), 1)

    def test_a_sleeping_apple_tv_is_woken_before_the_launch(self):
        atv = Atv(state=Power.Off)
        rc, doc, _ = self.play(FakePyatv([Conf()], atv))
        self.assertEqual((rc, doc["ok"], atv.woken, len(atv.launches)), (0, True, 1, 1))

    def test_an_awake_apple_tv_is_not_woken(self):
        atv = Atv(state=Power.On)
        self.play(FakePyatv([Conf()], atv))
        self.assertEqual(atv.woken, 0)

    def test_a_refused_launch_is_retried_once(self):
        atv = Atv(refuse_first=1)
        rc, doc, _ = self.play(FakePyatv([Conf()], atv))
        self.assertEqual((rc, doc["ok"], len(atv.launches)), (0, True, 2))

    def test_two_refusals_are_unreachable_and_the_connection_is_closed(self):
        atv = Atv(refuse_first=2)
        rc, doc, _ = self.play(FakePyatv([Conf()], atv))
        self.assertEqual((rc, doc["error"], len(atv.launches), atv.closed), (1, "unreachable", 2, 1))

    def test_the_budget_ends_a_stuck_connect_as_timeout(self):
        with mock.patch.object(B, "PLAY_BUDGET_SECONDS", 0.05):
            rc, doc, _ = self.play(FakePyatv([Conf()], connect_delay=2.0))
        self.assertEqual((rc, doc["error"]), (1, "timeout"))

    def test_an_error_message_never_leaks_into_the_output(self):
        _, doc, raw = self.play(FakePyatv([Conf()], connect_error=RuntimeError("password " + SECRET)))
        self.assertEqual(doc["error"], "unreachable")
        self.assertNotIn(SECRET, raw)
        self.assertEqual(doc["message"], "RuntimeError")


# ---- the scan without pyatv (issue #106) ---------------------------------------------------------------------------

GROUND_TRUTH = os.path.join(HERE, "..", "claudedocs", "research", "2026-12-12-apple-tv-handoff", "raw", "bridge-scan.json")
FAKE_CREDENTIALS = "FAKE-COMPANION-CREDENTIALS-0123456789"

# what each real Apple TV advertises (ids, names, addresses and models are the saved pyatv scan; the rest is made up but shaped like it)
TV_FACTS = {
    "Apple TV 4": ("AppleTV5,3", "5C0A8E41D2B7"),
    "Apple TV 4K (gen 2)": ("AppleTV11,1", "9B27F3A6C410"),
    "Apple TV 4K (gen 3)": ("AppleTV14,1", "E1D4608B5F93"),
}


class Phases(unittest.TestCase):
    """Every phase of a play is timed and reported on stderr as one line of numbers (issue #108)."""

    def setUp(self):
        p = mock.patch.object(B, "RETRY_PAUSE_SECONDS", 0)
        p.start()
        self.addCleanup(p.stop)
        p = mock.patch.object(B, "lean_lookup", mock.Mock(return_value=None))
        p.start()
        self.addCleanup(p.stop)

    def phases(self):
        lines = run_cli.err.splitlines()
        self.assertEqual(len(lines), 1, lines)
        return json.loads(lines[0])

    def test_a_play_reports_the_six_phases_in_order_as_numbers_only(self):
        rc, doc, raw = run_cli(PLAY, FakePyatv([Conf()], Atv(state=Power.Off)))
        self.assertEqual((rc, doc["ok"]), (0, True))
        report = self.phases()
        self.assertEqual(list(report), ["phases"])
        self.assertEqual(list(report["phases"]), ["import", "find", "connect", "apps", "wake", "launch"])
        self.assertTrue(all(type(v) in (int, float) and 0 <= v < 5 for v in report["phases"].values()))
        for text in (run_cli.err, raw):
            self.assertNotIn(SECRET, text)
        for private in ("7E:B5", "192.168", "http://", "Living Room"):
            self.assertNotIn(private, run_cli.err)

    def test_stdout_stays_the_one_json_answer_it_was(self):
        rc, doc, raw = run_cli(PLAY, FakePyatv([Conf()], Atv()))
        self.assertEqual(raw, '{"ok":true,"device":"Living Room"}\n')

    def test_a_refusal_reports_the_phases_up_to_where_it_stopped(self):
        rc, doc, _ = run_cli(PLAY, FakePyatv([Conf()], Atv(installed=("com.apple.TVMusic",))))
        self.assertEqual(doc["error"], "infuse_missing")
        self.assertEqual(list(self.phases()["phases"]), ["import", "find", "connect", "apps"])
        rc, doc, _ = run_cli(PLAY, FakePyatv([]))
        self.assertEqual(doc["error"], "not_found")
        self.assertEqual(list(self.phases()["phases"]), ["import", "find"])

    def test_a_request_that_fails_before_any_work_reports_no_phases(self):
        rc, doc, _ = run_cli(["play", "--id", "x", "--url", URL], FakePyatv([Conf()]))
        self.assertEqual(doc["error"], "bad_request")
        self.assertEqual(run_cli.err, "")
        rc, doc, _ = run_cli(["scan", "--json", "--storage", "/nonexistent/pyatv.conf"], FakePyatv([Conf()]))
        self.assertEqual(run_cli.err, "")

    def test_a_budget_that_ends_the_play_still_reports_the_time_it_ran(self):
        with mock.patch.object(B, "PLAY_BUDGET_SECONDS", 0.3):
            rc, doc, _ = run_cli(PLAY, FakePyatv([Conf()], connect_delay=5))
        self.assertEqual(doc["error"], "timeout")
        phases = self.phases()["phases"]
        self.assertEqual(list(phases), ["import", "find", "connect"])
        self.assertGreaterEqual(phases["connect"], 0.2)

    def test_the_lean_path_counts_the_lookup_and_the_lookup_by_address_as_find(self):
        lean = FakePyatv([Conf()], Atv())
        with mock.patch.object(B, "lean_lookup", mock.Mock(return_value=LEAN_DEVICE)), \
                mock.patch.object(B, "_load_pyatv_lean", lean):
            rc, doc, _ = run_cli(PLAY)
        self.assertEqual((rc, doc["ok"]), (0, True))
        self.assertEqual(list(self.phases()["phases"]), ["import", "find", "connect", "apps", "wake", "launch"])

    def test_the_timer_adds_up_a_phase_that_runs_twice_and_keeps_the_detail(self):
        ticks = iter([0.0, 1.0, 1.0, 3.5, 3.5, 4.0])
        timer = B.PhaseTimer(clock=lambda: next(ticks))
        with timer.phase("find", "lookup"):
            pass
        with timer.phase("find", "scan"):
            pass
        with timer.phase("connect"):
            pass
        self.assertEqual(timer.seconds, {"find": 3.5, "connect": 0.5})
        self.assertEqual(timer.detail, {"lookup": 1.0, "scan": 2.5})
        self.assertEqual(json.loads(timer.line()), {"phases": {"find": 3.5, "connect": 0.5}})

    def test_a_phase_that_raises_is_still_recorded(self):
        ticks = iter([0.0, 2.0])
        timer = B.PhaseTimer(clock=lambda: next(ticks))
        with self.assertRaises(KeyError):
            with timer.phase("apps"):
                raise KeyError("x")
        self.assertEqual(timer.seconds, {"apps": 2.0})
        self.assertEqual(B.PhaseTimer().line(), "")

    def test_a_warm_play_says_so_and_has_no_import_phase(self):
        timer = B.PhaseTimer()
        timer.warm = True
        timer.seconds = {"find": 1.0}
        self.assertEqual(json.loads(timer.line()), {"phases": {"find": 1.0}, "warm": True})

    def test_the_probe_hook_stops_before_the_wake_and_the_launch(self):
        for stop, expected in (("find", []), ("apps", [])):
            atv, fake = Atv(state=Power.Off), FakePyatv([Conf()])
            fake.atv = atv
            args = types.SimpleNamespace(id="7E:B5:15:82:42:13", address="192.168.68.20", url=URL, position=0.0,
                                         storage="/nonexistent/pyatv.conf", stop_after=stop)
            timer = B.PhaseTimer()
            doc = asyncio.run(B._play_with(args, fake(), False, timer))
            self.assertEqual(doc["stopped_after"], stop)
            self.assertEqual((atv.launches, atv.woken), ([], 0))
            self.assertEqual(atv.closed, 0 if stop == "find" else 1)
            self.assertEqual(fake.connects, [] if stop == "find" else ["7E:B5:15:82:42:13"])
            self.assertNotIn("wake", timer.seconds)
            self.assertNotIn("launch", timer.seconds)

    def test_the_command_line_has_no_way_to_set_the_probe_hook(self):
        rc, doc, _ = run_cli(PLAY + ["--stop-after", "apps"], FakePyatv([Conf()]))
        self.assertEqual((rc, doc["error"]), (1, "bad_request"))



class Warm(unittest.TestCase):
    """The warm launcher: import ahead, say ready, wait for one request on stdin (issue #108)."""

    def setUp(self):
        p = mock.patch.object(B, "RETRY_PAUSE_SECONDS", 0)
        p.start()
        self.addCleanup(p.stop)
        self.full_loader = mock.Mock(side_effect=AssertionError("the full pyatv must not load"))
        p = mock.patch.object(B, "_load_pyatv", self.full_loader)
        p.start()
        self.addCleanup(p.stop)
        p = mock.patch.object(B, "lean_lookup", mock.Mock(return_value=LEAN_DEVICE))
        p.start()
        self.addCleanup(p.stop)
        p = mock.patch.object(B, "_forget_pyatv", mock.Mock())
        self.forget = p.start()
        self.addCleanup(p.stop)
        self.rfd, self.wfd = os.pipe()
        self.addCleanup(self.close_pipe)
        self.out, self.err = io.StringIO(), io.StringIO()

    def close_pipe(self):
        for fd in (self.rfd, self.wfd):
            try:
                os.close(fd)
            except OSError:
                pass

    def serve(self, loader, idle=5.0):
        """warm_serve on a thread, so the test can write to its stdin while it waits; (thread, result list)."""
        result = []
        th = threading.Thread(target=lambda: result.append(B.warm_serve(self.rfd, self.out, self.err, loader=loader, idle=idle)))
        th.start()
        self.addCleanup(th.join, 10)
        return th, result

    def send(self, data: bytes):
        os.write(self.wfd, data)

    def request(self, **over):
        doc = {"id": "7E:B5:15:82:42:13", "address": "192.168.68.20", "url": URL, "position": 123.9,
               "storage": "/nonexistent/pyatv.conf"}
        doc.update(over)
        return (json.dumps(doc) + "\n").encode()

    def wait_for_ready(self):
        for _ in range(500):
            if self.out.getvalue().endswith("\n"):
                return
            time.sleep(0.01)
        self.fail("no ready line")

    def test_it_says_ready_after_the_import_and_touches_no_apple_tv_and_no_file_until_a_request_comes(self):
        fake = FakePyatv([Conf()], Atv())
        th, result = self.serve(fake)
        self.wait_for_ready()
        ready = json.loads(self.out.getvalue())
        self.assertEqual(list(ready), ["ready", "import"])
        self.assertTrue(ready["ready"])
        self.send(b"\n\n")                       # the list was asked for again: nothing happens
        time.sleep(0.15)
        self.assertEqual((fake.scans, fake.connects, fake.loaded, fake.atv.launches), ([], [], [], []))
        self.assertEqual(result, [])
        os.close(self.wfd)                      # the service is gone
        th.join(5)
        self.assertEqual(result, [0])
        self.assertEqual((fake.scans, fake.connects, fake.loaded, fake.atv.launches), ([], [], [], []))

    def test_a_request_is_played_like_the_command_line_and_the_process_is_done(self):
        atv = Atv()
        fake = FakePyatv([Conf()], atv)
        th, result = self.serve(fake)
        self.wait_for_ready()
        self.send(self.request())
        th.join(5)
        self.assertEqual(result, [0])
        lines = self.out.getvalue().splitlines()
        self.assertEqual([json.loads(x) for x in lines][1:], [{"ok": True, "device": "Living Room"}])
        self.assertEqual(atv.launches, [B.deep_link(URL, 123.9)])
        self.assertEqual(atv.closed, 1)
        self.assertEqual(fake.loaded, ["/nonexistent/pyatv.conf"])       # the pairing file is read when the request comes
        self.assertEqual((fake.scans[0]["identifier"], fake.scans[0]["hosts"]), (None, ["192.168.68.20"]))
        phases = json.loads(self.err.getvalue())
        self.assertTrue(phases["warm"])
        self.assertEqual(list(phases["phases"]), ["find", "connect", "apps", "wake", "launch"])    # no import: it was done ahead
        self.assertNotIn(SECRET, self.out.getvalue() + self.err.getvalue())
        self.full_loader.assert_not_called()

    def test_only_the_first_request_is_played(self):
        atv = Atv()
        th, result = self.serve(FakePyatv([Conf()], atv))
        self.wait_for_ready()
        self.send(self.request() + self.request(position=5))
        th.join(5)
        self.assertEqual(len(atv.launches), 1)

    def test_a_refusal_is_answered_as_the_play_answers_it(self):
        th, result = self.serve(FakePyatv([Conf()], Atv(installed=("com.apple.TVMusic",))))
        self.wait_for_ready()
        self.send(self.request())
        th.join(5)
        self.assertEqual(result, [1])
        self.assertEqual(json.loads(self.out.getvalue().splitlines()[1])["error"], "infuse_missing")
        self.assertEqual(list(json.loads(self.err.getvalue())["phases"]), ["find", "connect", "apps"])

    def test_a_request_that_is_not_exactly_what_the_service_sends_is_bad_request_and_connects_to_nothing(self):
        bad = [b"not json\n", b"[1]\n", b"{}\n", self.request(extra=1), self.request(url="http://evil.example/x.mp4"),
               self.request(id="x"), self.request(address="999.1.1.1"), self.request(position="12"), self.request(position=True),
               self.request(position=float("nan")), self.request(storage=5), self.request(url=URL + "/../x")]
        for line in bad:
            out, err = io.StringIO(), io.StringIO()
            rfd, wfd = os.pipe()
            fake = FakePyatv([Conf()], Atv())
            os.write(wfd, b"\n" + line)
            code = B.warm_serve(rfd, out, err, loader=fake, idle=2)
            os.close(rfd)
            os.close(wfd)
            self.assertEqual((code, json.loads(out.getvalue().splitlines()[1])["error"]), (1, "bad_request"), line)
            self.assertEqual((fake.scans, fake.connects, fake.atv.launches), ([], [], []), line)

    def test_it_leaves_when_nothing_is_said_for_the_idle_limit_and_a_blank_line_starts_the_limit_over(self):
        atv = Atv()
        t0 = time.monotonic()
        th, result = self.serve(FakePyatv([Conf()], atv), idle=0.5)
        self.wait_for_ready()
        time.sleep(0.3)
        self.send(b"\n")
        time.sleep(0.3)                         # 0.6 s after the start: past the first limit, inside the second
        self.assertEqual(result, [])
        th.join(5)
        self.assertEqual(result, [0])
        self.assertGreaterEqual(time.monotonic() - t0, 0.75)
        self.assertEqual((atv.launches, self.err.getvalue()), ([], ""))

    def test_a_lean_import_that_fails_says_not_ready_and_leaves(self):
        th, result = self.serve(mock.Mock(side_effect=B.LeanFallback("lean import failed")))
        th.join(5)
        self.assertEqual((result, self.out.getvalue()), ([1], '{"ready":false}\n'))

    def test_an_apple_tv_the_lean_path_cannot_play_gets_the_full_library_as_before(self):
        atv = Atv()
        full = FakePyatv([Conf()], atv)
        lean = FakePyatv([Conf()], Atv())
        with mock.patch.object(B, "lean_lookup", mock.Mock(return_value=None)), mock.patch.object(B, "_load_pyatv", full):
            th, result = self.serve(lean)
            self.wait_for_ready()
            self.send(self.request())
            th.join(5)
        self.assertEqual((result, atv.launches), ([0], [B.deep_link(URL, 123.9)]))
        self.assertEqual((lean.scans, lean.connects), ([], []))
        self.forget.assert_called()
        phases = json.loads(self.err.getvalue())
        self.assertTrue(phases["warm"] and "import" in phases["phases"])

    def test_the_script_runs_as_a_process_that_exits_on_end_of_input_and_on_sigterm(self):
        code = ("import sys; sys.path.insert(0, %r); import atv_bridge as B; "
                "sys.exit(B.warm_serve(0, sys.stdout, sys.stderr, loader=lambda: 'lib', idle=30))" % HERE)
        for how, expected in (("eof", 0), ("term", -signal.SIGTERM)):
            p = subprocess.Popen([sys.executable, "-I", "-c", code], stdin=subprocess.PIPE, stdout=subprocess.PIPE,
                                 stderr=subprocess.PIPE)
            try:
                self.assertTrue(json.loads(p.stdout.readline())["ready"])
                p.stdin.write(b"\n")
                p.stdin.flush()
                if how == "eof":
                    p.stdin.close()
                else:
                    p.send_signal(signal.SIGTERM)
                self.assertEqual(p.wait(10), expected)
            finally:
                p.kill()
                p.wait()
                p.stdout.close()
                p.stderr.close()
                if p.stdin and not p.stdin.closed:
                    p.stdin.close()

    def test_the_command_is_warm_and_nothing_else_reaches_it_and_it_is_not_a_play(self):
        with mock.patch.object(B, "warm_serve", mock.Mock(return_value=0)) as serve:
            self.assertEqual(B.main(["warm"]), 0)
        self.assertEqual(serve.call_count, 1)
        rc, doc, _ = run_cli(["warm", "--id", "x"])
        self.assertEqual((rc, doc["error"]), (1, "bad_request"))



def _name(n):
    return b"".join(bytes([len(label.encode())]) + label.encode() for label in n.split(".")) + b"\0"


def _rr(name, rtype, rdata, ttl=120):
    return _name(name) + struct.pack("!HHIH", rtype, 0x8001, ttl, len(rdata)) + rdata


def _txt(props):
    return b"".join(bytes([len(kv)]) + kv for kv in (k.encode() + b"=" + v.encode() for k, v in props.items()))


def _reply(answers, additional=()):
    return struct.pack("!6H", 0, 0x8400, 0, len(answers), 0, len(additional)) + b"".join(answers) + b"".join(additional)


def advertise(stype, instance, host, address, port, props, with_records=True):
    """One reply the way an Apple device sends it: the PTR as answer, SRV, TXT and A as additional records."""
    full = instance + "." + stype
    ptr = _rr(stype, 12, _name(full))
    if not with_records:
        return _reply([ptr])
    return _reply([ptr], [_rr(full, 33, struct.pack("!3H", 0, 0, port) + _name(host)), _rr(full, 16, _txt(props)),
                          _rr(host, 1, socket.inet_aton(address))])


def apple_tv_packets(dev, with_companion=True):
    model, rtid = TV_FACTS[dev["model"]]
    host = dev["name"].replace(" ", "-") + ".local"
    out = [advertise("_airplay._tcp.local", dev["name"], host, dev["address"], 7000, {"deviceid": dev["id"], "model": model, "osvers": "18.1"}),
           advertise("_raop._tcp.local", dev["id"].replace(":", "") + "@" + dev["name"], host, dev["address"], 7000, {"am": model, "ov": "18.1"})]
    if with_companion:
        out.append(advertise("_companion-link._tcp.local", dev["name"], host, dev["address"], 49153, {"rpmrtid": rtid, "rpmd": model, "rpfl": "0x36782"}))
    return out


OTHER_PACKETS = [   # the rest of the home: a HomePod mini, a Mac and an AV receiver (all in the saved scan, none an Apple TV)
    advertise("_airplay._tcp.local", "Kids Room", "Kids-Room.local", "192.168.68.68", 7000, {"deviceid": "C6:87:B0:6D:BC:5C", "model": "AudioAccessory5,1"}),
    advertise("_companion-link._tcp.local", "macstudio", "macstudio.local", "192.168.68.74", 49174, {"rpmrtid": "3220A40D93AE", "rpmd": "Mac14,13"}),
    advertise("_airplay._tcp.local", "Receiver", "Receiver.local", "192.168.68.70", 7000, {"deviceid": "94:6A:B0:3A:B8:74", "model": "RX-V685"}),
]


def ground_truth():
    with open(GROUND_TRUTH, encoding="utf-8") as fh:
        return json.load(fh)["devices"]


def heard(packets_by_source):
    """A Listener that has been fed these packets: [(source address, datagram)]."""
    listener = B.Listener()
    for source, data in packets_by_source:
        listener.feed(source, data)
    return listener


def whole_lan(with_companion=True):
    out = []
    for dev in ground_truth():
        out += [(dev["address"], p) for p in apple_tv_packets(dev, with_companion)]
    return out + [("192.168.68.99", p) for p in OTHER_PACKETS]


def write_pairing(folder, entries, version=1):
    path = os.path.join(folder, "pyatv.conf")
    with open(path, "w", encoding="utf-8") as fh:
        json.dump({"version": version, "devices": entries}, fh)
    return path


class LeanScan(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        self.nofile = os.path.join(self.tmp.name, "absent.conf")

    def devices(self, packets, storage=None):
        return B.lean_devices(heard(packets), storage or self.nofile)["devices"]

    def test_finds_the_same_apple_tvs_as_the_saved_pyatv_scan(self):
        self.assertEqual(self.devices(whole_lan()), ground_truth())

    def test_the_answer_does_not_depend_on_the_order_the_replies_arrive_in(self):
        lan = whole_lan()
        self.assertEqual(self.devices(list(reversed(lan))), ground_truth())

    def test_a_homepod_a_mac_and_a_receiver_are_not_listed(self):
        names = [d["name"] for d in self.devices(whole_lan())]
        for other in ("Kids Room", "macstudio", "Receiver"):
            self.assertNotIn(other, names)

    def test_ready_needs_a_companion_entry_in_the_pairing_file_for_that_device(self):
        projector = next(d for d in ground_truth() if d["name"] == "Projector Apple TV")
        path = write_pairing(self.tmp.name, [
            {"protocols": {"companion": {"identifier": TV_FACTS[projector["model"]][1], "credentials": FAKE_CREDENTIALS}}}])
        got = {d["name"]: (d["ready"], d["reason"]) for d in self.devices(whole_lan(), path)}
        self.assertEqual(got, {"Basement Apple TV": (False, "not_paired"), "Bedroom Apple TV": (False, "not_paired"),
                               "Projector Apple TV": (True, None)})

    def test_a_pairing_entry_is_found_by_the_airplay_id_too_as_pyatv_does(self):
        path = write_pairing(self.tmp.name, [{"protocols": {
            "airplay": {"identifier": "46:E4:CE:F7:C7:4A"}, "companion": {"identifier": "other", "credentials": FAKE_CREDENTIALS}}}])
        got = {d["name"]: d["ready"] for d in self.devices(whole_lan(), path)}
        self.assertEqual(got, {"Basement Apple TV": True, "Bedroom Apple TV": False, "Projector Apple TV": False})

    def test_empty_credentials_or_no_companion_service_is_not_ready(self):
        entry = lambda creds: [{"protocols": {"companion": {"identifier": TV_FACTS["Apple TV 4"][1], "credentials": creds}}}]
        self.assertFalse(self.devices(whole_lan(), write_pairing(self.tmp.name, entry("")))[0]["ready"])
        self.assertFalse(self.devices(whole_lan(), write_pairing(self.tmp.name, entry(None)))[0]["ready"])
        # the Apple TV does not advertise Companion: the entry matches by its airplay id but there is nothing to connect to
        path = write_pairing(self.tmp.name, [{"protocols": {"airplay": {"identifier": "46:E4:CE:F7:C7:4A"}, "companion": {"credentials": FAKE_CREDENTIALS}}}])
        self.assertFalse(self.devices(whole_lan(with_companion=False), path)[0]["ready"])

    def test_output_never_holds_a_credential(self):
        path = write_pairing(self.tmp.name, [{"protocols": {"companion": {"identifier": TV_FACTS["Apple TV 4"][1], "credentials": FAKE_CREDENTIALS}}}])
        self.assertNotIn(FAKE_CREDENTIALS, json.dumps(B.lean_devices(heard(whole_lan()), path)))

    def test_pairing_file_that_is_not_the_format_raises_so_that_pyatv_decides(self):
        for text in ("not json", "[]", '{"version": 2, "devices": []}', '{"version": true, "devices": []}', '{"version": 1}',
                     '{"version": 1, "devices": [5]}', '{"version": 1, "devices": [{"protocols": {"companion": {"credentials": 7}}}]}',
                     '{"version": 1, "devices": [{"protocols": {"companion": {"identifier": 7}}}]}'):
            path = os.path.join(self.tmp.name, "bad.conf")
            with open(path, "w", encoding="utf-8") as fh:
                fh.write(text)
            with self.assertRaises(B.LeanUnsupported, msg=text):
                B.read_pairing(path)

    def test_a_pairing_file_it_cannot_read_fails_before_any_listening(self):
        path = os.path.join(self.tmp.name, "bad.conf")
        with open(path, "w", encoding="utf-8") as fh:
            fh.write("{broken")
        with mock.patch.object(B, "listen", mock.Mock(side_effect=AssertionError("must not listen"))):
            with self.assertRaises(B.LeanUnsupported):
                B.lean_scan(path)

    def test_no_pairing_file_means_nothing_is_ready(self):
        self.assertEqual(B.read_pairing(self.nofile), [])
        self.assertEqual({d["ready"] for d in self.devices(whole_lan())}, {False})

    def test_an_older_apple_tv_with_mediaremote_takes_that_service_s_id_and_name(self):
        host = "Den.local"
        lan = [("192.168.68.30", advertise("_mediaremotetv._tcp.local", "Den", host, "192.168.68.30", 49152,
                                           {"UniqueIdentifier": "11111111-2222-3333-4444-555555555555", "Name": "Den TV", "SystemBuildVersion": "18M60"})),
               ("192.168.68.30", advertise("_airplay._tcp.local", "Den", host, "192.168.68.30", 7000, {"deviceid": "AA:BB:CC:DD:EE:01", "model": "AppleTV5,3"}))]
        got = self.devices(lan)
        self.assertEqual([(d["id"], d["name"], d["model"]) for d in got], [("11111111-2222-3333-4444-555555555555", "Den TV", "Apple TV 4")])

    def test_a_third_generation_apple_tv_has_its_id_from_the_home_sharing_name(self):
        lan = [("192.168.68.31", advertise("_appletv-v2._tcp.local", "0EBA55E6C1F2_ignored", "Hall.local", "192.168.68.31", 3689, {"Name": "Hall TV"})),
               ("192.168.68.31", advertise("_airplay._tcp.local", "Hall TV", "Hall.local", "192.168.68.31", 7000, {"model": "AppleTV3,2"}))]
        got = self.devices(lan)
        self.assertEqual([(d["id"], d["name"], d["model"]) for d in got], [("0EBA55E6C1F2", "Hall TV", "Apple TV 3")])

    def test_the_model_can_come_from_device_info_by_internal_name(self):
        info = advertise("_device-info._tcp.local", "Loft", "Loft.local", "192.168.68.32", 0, {"model": "J305AP"})
        air = advertise("_airplay._tcp.local", "Loft", "Loft.local", "192.168.68.32", 7000, {"deviceid": "AA:BB:CC:DD:EE:02"})
        self.assertEqual(self.devices([("192.168.68.32", air)]), [])    # no model anywhere: not an Apple TV
        got = self.devices([("192.168.68.32", air), ("192.168.68.32", info)])
        self.assertEqual([(d["name"], d["model"]) for d in got], [("Loft", "Apple TV 4K (gen 2)")])

    def test_a_reply_that_also_carries_another_service_is_ignored_like_pyatv_ignores_it(self):
        dev = ground_truth()[0]
        mixed = advertise("_homekit._tcp.local", "Basement", "x.local", dev["address"], 1234, {"id": "1"})
        listener = B.Listener()
        self.assertFalse(listener.feed(dev["address"], mixed))
        self.assertEqual(listener.sources, {})

    def test_a_broken_packet_is_dropped_without_an_error(self):
        listener = B.Listener()
        good = apple_tv_packets(ground_truth()[0])[0]
        for bad in (b"", b"\x00" * 5, good[:40], good[:-3], struct.pack("!6H", 0, 0x0100, 1, 0, 0, 0) + _name("x._tcp.local") + b"\0\x0c\0\x01"):
            self.assertFalse(listener.feed("192.168.68.5", bad))
        self.assertEqual(listener.sources, {})

    def test_compressed_names_are_followed(self):
        # PTR _airplay._tcp.local -> "Cmp" + pointer to that same name; SRV/TXT/A named by pointers into the PTR's rdata
        head = struct.pack("!6H", 0, 0x8400, 0, 1, 0, 3)
        ptr_name = _name("_airplay._tcp.local")
        ptr = ptr_name + struct.pack("!HHIH", 12, 1, 120, 1 + 3 + 2) + b"\x03Cmp" + b"\xc0\x0c"
        inst_off = 12 + len(ptr_name) + 10                                    # where the instance name starts (inside the PTR rdata)
        host = _name("Cmp-Host.local")
        srv = b"\xc0" + bytes([inst_off]) + struct.pack("!HHIH", 33, 1, 120, 6 + len(host)) + struct.pack("!3H", 0, 0, 7000) + host
        txt = b"\xc0" + bytes([inst_off]) + struct.pack("!HHIH", 16, 1, 120, len(_txt({"deviceid": "AA:BB:CC:DD:EE:03", "model": "AppleTV14,1"}))) + _txt({"deviceid": "AA:BB:CC:DD:EE:03", "model": "AppleTV14,1"})
        a_rec = host + struct.pack("!HHIH", 1, 1, 120, 4) + socket.inet_aton("192.168.68.33")
        got = self.devices([("192.168.68.33", head + ptr + srv + txt + a_rec)])
        self.assertEqual([(d["id"], d["name"], d["address"]) for d in got], [("AA:BB:CC:DD:EE:03", "Cmp", "192.168.68.33")])

    def test_a_host_that_answers_with_names_only_is_asked_for_them_one_by_one(self):
        dev = ground_truth()[0]
        listener = B.Listener()
        names_only = advertise("_airplay._tcp.local", dev["name"], "h.local", dev["address"], 7000, {}, with_records=False)
        self.assertTrue(listener.feed(dev["address"], names_only))
        follow = listener.unicasts[dev["address"]]
        asked, pos = [], 12
        count = struct.unpack("!H", follow[0][4:6])[0]
        for _ in range(count):
            name, pos = B._dns_name(follow[0], pos)
            asked.append((name, struct.unpack("!H", follow[0][pos:pos + 2])[0]))
            pos += 4
        self.assertEqual(asked, [(dev["name"] + "._airplay._tcp.local", B.T_ANY), ("_sleep-proxy._udp.local", B.T_ANY)])
        self.assertEqual(B.lean_devices(listener, self.nofile)["devices"], [])    # nothing known yet: port 0 means "not here"
        listener.feed(dev["address"], apple_tv_packets(dev)[0])                   # the answer to that question
        self.assertEqual([d["name"] for d in B.lean_devices(listener, self.nofile)["devices"]], [dev["name"]])

    def test_the_questions_are_the_ones_pyatv_asks(self):
        qs = B.dns_queries(B.SERVICE_TYPES, B.T_PTR)
        self.assertEqual(len(qs), 3)
        names = []
        for q in qs:
            pos, n = 12, struct.unpack("!H", q[4:6])[0]
            for _ in range(n):
                name, pos = B._dns_name(q, pos)
                qtype, qclass = struct.unpack("!HH", q[pos:pos + 4])
                self.assertEqual((qtype, qclass), (B.T_PTR, 0x8001))      # PTR, unicast reply wanted
                pos += 4
                names.append(name)
            self.assertEqual(names[-1], "_sleep-proxy._udp.local")
        self.assertIn("_companion-link._tcp.local", names)
        self.assertIn("_airplay._tcp.local", names)

    def test_run_scan_uses_the_lean_answer_and_never_loads_pyatv(self):
        boom = mock.Mock(side_effect=AssertionError("pyatv must not load"))
        canned = {"ok": True, "devices": ground_truth()}
        with mock.patch.object(B, "lean_scan", mock.Mock(return_value=canned)) as lean, mock.patch.object(B, "_load_pyatv", boom):
            rc, doc, _ = run_cli(["scan", "--json", "--storage", "/nonexistent/pyatv.conf"])
        self.assertEqual((rc, doc), (0, canned))
        lean.assert_called_once_with("/nonexistent/pyatv.conf")
        boom.assert_not_called()

    def test_when_the_lean_scan_fails_the_pyatv_scan_answers(self):
        fake = FakePyatv([Conf("46:E4:CE:F7:C7:4A", "Basement Apple TV", "Gen4", "Apple TV 4", "192.168.68.81", creds=None)])
        for failure in (OSError("no multicast"), B.LeanUnsupported("pairing file format"), ValueError("odd packet"), KeyError("x")):
            with mock.patch.object(B, "lean_scan", mock.Mock(side_effect=failure)):
                rc, doc, _ = run_cli(["scan", "--json", "--storage", "/nonexistent/pyatv.conf"], fake)
            self.assertEqual((rc, doc["ok"], [d["name"] for d in doc["devices"]]), (0, True, ["Basement Apple TV"]), repr(failure))

    def test_the_scan_loads_neither_pyatv_nor_asyncio(self):
        code = ("import sys; sys.path.insert(0, %r); import atv_bridge as B\n"
                "B.listen = lambda *a, **k: None\n"
                "rc = B.main(['scan', '--json', '--storage', '/nonexistent/x.conf'])\n"
                "print(rc, sorted(m for m in ('asyncio', 'pyatv', 'aiohttp', 'pydantic', 'zeroconf') if m in sys.modules))" % HERE)
        out = subprocess.run([sys.executable, "-I", "-c", code], capture_output=True, text=True, timeout=30)
        self.assertEqual(out.stdout.splitlines()[-1], "0 []", out.stderr)

# ---- the play without the whole of pyatv (issue #106) --------------------------------------------------------------

REAL_FORGET = B._forget_pyatv
LEAN_DEVICE = {"id": "7E:B5:15:82:42:13", "name": "Living Room", "model": "AppleTV11,1", "address": "192.168.68.20",
               "model_text": "Apple TV 4K (gen 2)", "ids": ["7E:B5:15:82:42:13", "9B27F3A6C410"], "companion": True}


class PlayLean(unittest.TestCase):
    def setUp(self):
        p = mock.patch.object(B, "RETRY_PAUSE_SECONDS", 0)
        p.start()
        self.addCleanup(p.stop)
        self.full_loader = mock.Mock(side_effect=AssertionError("the full pyatv must not load"))
        p = mock.patch.object(B, "_load_pyatv", self.full_loader)
        p.start()
        self.addCleanup(p.stop)
        p = mock.patch.object(B, "lean_lookup", mock.Mock(return_value=LEAN_DEVICE))
        p.start()
        self.addCleanup(p.stop)
        p = mock.patch.object(B, "_forget_pyatv", mock.Mock())
        self.forget = p.start()
        self.addCleanup(p.stop)

    def play(self, lean, full=None, argv=PLAY):
        loader = mock.Mock(side_effect=lean) if isinstance(lean, BaseException) else lean
        with mock.patch.object(B, "_load_pyatv_lean", loader):
            if full is not None:
                with mock.patch.object(B, "_load_pyatv", full):
                    return run_cli(argv)
            return run_cli(argv)

    def test_the_launch_is_the_same_and_pyatv_is_asked_for_the_address_only(self):
        atv = Atv()
        lean = FakePyatv([Conf()], atv)
        rc, doc, raw = self.play(lean)
        self.assertEqual((rc, doc), (0, {"ok": True, "device": "Living Room"}))
        self.assertEqual(atv.launches, [B.deep_link(URL, 123.9)])
        self.assertEqual(atv.closed, 1)
        self.assertEqual((lean.scans[0]["identifier"], lean.scans[0]["hosts"]), (None, ["192.168.68.20"]))
        self.assertEqual(lean.connects, ["7E:B5:15:82:42:13"])
        self.full_loader.assert_not_called()
        self.assertNotIn(SECRET, raw)

    def test_a_failed_lean_import_starts_again_with_the_full_pyatv(self):
        atv = Atv()
        full = FakePyatv([Conf()], atv)
        rc, doc, _ = self.play(B.LeanFallback("lean import failed"), full)
        self.assertEqual((rc, doc), (0, {"ok": True, "device": "Living Room"}))
        self.assertEqual(atv.launches, [B.deep_link(URL, 123.9)])
        self.assertEqual(full.scans[0]["identifier"], "7E:B5:15:82:42:13")

    def test_nothing_found_by_address_starts_again_with_the_full_pyatv_and_forgets_the_lean_modules(self):
        lean, atv = FakePyatv([]), Atv()
        full = FakePyatv([Conf()], atv)
        rc, doc, _ = self.play(lean, full)
        self.assertEqual((rc, doc["ok"]), (0, True))
        self.assertEqual(lean.connects, [])
        self.forget.assert_called()
        self.assertEqual(len(atv.launches), 1)

    def test_no_credentials_in_the_lean_conf_is_never_answered_not_paired_by_the_lean_path(self):
        lean = FakePyatv([Conf(creds=None)])
        atv = Atv()
        full = FakePyatv([Conf()], atv)
        rc, doc, _ = self.play(lean, full)
        self.assertEqual((rc, doc["ok"]), (0, True))
        self.assertEqual(lean.connects, [])
        self.assertEqual(len(atv.launches), 1)

    def test_a_full_pyatv_that_also_finds_nothing_says_not_found_as_before(self):
        rc, doc, _ = self.play(FakePyatv([]), FakePyatv([]))
        self.assertEqual((rc, doc["error"]), (1, "not_found"))

    def test_after_the_connect_started_there_is_no_second_try_with_the_full_pyatv(self):
        for error, expected in ((Err.AuthenticationError("x"), "not_paired"), (RuntimeError("boom"), "unreachable")):
            rc, doc, _ = self.play(FakePyatv([Conf()], connect_error=error))
            self.assertEqual((rc, doc["error"]), (1, expected))
        atv = Atv(refuse_first=2)
        rc, doc, _ = self.play(FakePyatv([Conf()], atv))
        self.assertEqual((rc, doc["error"]), (1, "unreachable"))
        self.assertEqual(len(atv.launches), 2)
        self.full_loader.assert_not_called()

    def test_infuse_missing_is_answered_by_the_lean_path_too(self):
        rc, doc, _ = self.play(FakePyatv([Conf()], Atv(installed=("com.apple.TVMusic",))))
        self.assertEqual((rc, doc["error"]), (1, "infuse_missing"))

    def test_a_lookup_that_cannot_tell_leaves_everything_to_the_full_pyatv(self):
        full = FakePyatv([Conf()], Atv())
        lean_loader = mock.Mock(side_effect=AssertionError("the lean pyatv must not load"))
        with mock.patch.object(B, "lean_lookup", mock.Mock(return_value=None)), mock.patch.object(B, "_load_pyatv_lean", lean_loader):
            with mock.patch.object(B, "_load_pyatv", full):
                rc, doc, _ = run_cli(PLAY)
        self.assertEqual((rc, doc["ok"]), (0, True))
        lean_loader.assert_not_called()

    def test_a_failed_lean_import_forgets_what_it_loaded_and_says_so(self):
        loaded = {"pyatv": types.ModuleType("pyatv"), "pyatv.core": types.ModuleType("pyatv.core"),
                  "pyatv_other": types.ModuleType("pyatv_other"), "aiohttp": types.ModuleType("aiohttp")}
        with mock.patch.dict(sys.modules, loaded), mock.patch("importlib.util.find_spec", side_effect=ImportError("no pyatv")), \
                mock.patch.object(B, "_forget_pyatv", REAL_FORGET):
            with self.assertRaises(B.LeanFallback):
                B._load_pyatv_lean()
            self.assertNotIn("pyatv", sys.modules)
            self.assertNotIn("pyatv.core", sys.modules)
            self.assertIn("pyatv_other", sys.modules)
            self.assertIn("aiohttp", sys.modules)


class LeanLookup(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        self.args = types.SimpleNamespace(address="192.168.68.20", id="7E:B5:15:82:42:13", storage=os.path.join(self.tmp.name, "pyatv.conf"))

    def pair(self, creds=FAKE_CREDENTIALS, ident="9B27F3A6C410"):
        write_pairing(self.tmp.name, [{"protocols": {"companion": {"identifier": ident, "credentials": creds}}}])

    def lookup(self, device=LEAN_DEVICE):
        with mock.patch.object(B, "lookup_device", mock.Mock(return_value=device)) as m:
            return B.lean_lookup(self.args), m

    def test_a_device_that_answers_with_its_id_and_companion_and_credentials_is_lean(self):
        self.pair()
        dev, m = self.lookup()
        self.assertEqual(dev, LEAN_DEVICE)
        m.assert_called_once_with("192.168.68.20", "7E:B5:15:82:42:13")

    def test_every_thing_that_is_missing_leaves_it_to_the_full_pyatv(self):
        self.pair()
        self.assertIsNone(self.lookup(None)[0])                                              # nothing answered
        self.assertIsNone(self.lookup(dict(LEAN_DEVICE, ids=["AA:BB:CC:DD:EE:FF"]))[0])      # another device is there now
        self.assertIsNone(self.lookup(dict(LEAN_DEVICE, companion=False))[0])                # no Companion service
        self.pair(creds="")
        self.assertIsNone(self.lookup()[0])                                                  # no credentials
        self.pair(ident="0000")
        self.assertIsNone(self.lookup()[0])                                                  # credentials are for another device
        os.remove(self.args.storage)
        self.assertIsNone(self.lookup()[0])                                                  # no pairing file at all
        self.args.address = None
        self.assertIsNone(self.lookup()[0])                                                  # no address to ask

    def test_it_never_raises(self):
        self.pair()
        with mock.patch.object(B, "lookup_device", mock.Mock(side_effect=OSError("Errno 65"))):
            self.assertIsNone(B.lean_lookup(self.args))
        with open(self.args.storage, "w", encoding="utf-8") as fh:
            fh.write("{broken")
        self.assertIsNone(self.lookup()[0])

    def test_lookup_device_asks_one_host_and_stops_when_it_has_the_id_and_companion(self):
        dev = dict(ground_truth()[1], address="127.0.0.1")
        packets = apple_tv_packets(dev)
        responder = LoopbackResponder(packets)
        responder.start()
        self.addCleanup(responder.sock.close)
        self.addCleanup(responder.stop.set)
        t = time.monotonic()
        with mock.patch.object(B, "MDNS_GROUP", ("224.0.0.251", responder.group[1])), mock.patch.object(B, "local_addresses", return_value=[]):
            got = B.lookup_device("127.0.0.1", dev["id"], seconds=3)
        self.assertLess(time.monotonic() - t, 1.5)
        self.assertEqual((got["id"], got["name"], got["companion"]), (dev["id"], dev["name"], True))
        self.assertIn(dev["id"], got["ids"])

    def test_lookup_device_returns_none_when_nobody_answers(self):
        responder = LoopbackResponder([])
        responder.start()
        self.addCleanup(responder.sock.close)
        self.addCleanup(responder.stop.set)
        with mock.patch.object(B, "MDNS_GROUP", ("224.0.0.251", responder.group[1])):
            self.assertIsNone(B.lookup_device("127.0.0.1", "7E:B5:15:82:42:13", seconds=0.4))

    def test_forget_pyatv_leaves_the_other_modules_alone(self):
        keep = {"pyatv_x": types.ModuleType("pyatv_x"), "aiohttp": types.ModuleType("aiohttp")}
        gone = {"pyatv": types.ModuleType("pyatv"), "pyatv.interface": types.ModuleType("pyatv.interface")}
        with mock.patch.dict(sys.modules, {**keep, **gone}):
            B._forget_pyatv()
            self.assertEqual(sorted(m for m in sys.modules if m.startswith("pyatv")), ["pyatv_x"])
            self.assertIn("aiohttp", sys.modules)


class LoopbackResponder(threading.Thread):
    """Stands in for the multicast group: answers every question from one datagram socket with canned replies."""

    def __init__(self, packets, delay=0.0):
        super().__init__(daemon=True)
        self.sock = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
        self.sock.bind(("127.0.0.1", 0))
        self.sock.settimeout(0.1)
        self.packets, self.delay, self.questions, self.stop = packets, delay, 0, threading.Event()
        self.group = self.sock.getsockname()

    def run(self):
        while not self.stop.is_set():
            try:
                _data, who = self.sock.recvfrom(9000)
            except socket.timeout:
                continue
            self.questions += 1
            time.sleep(self.delay)
            for pkt in self.packets:
                self.sock.sendto(pkt, who)


class Listen(unittest.TestCase):
    def run_listen(self, packets, **kw):
        responder = LoopbackResponder(packets)
        responder.start()
        self.addCleanup(responder.sock.close)
        self.addCleanup(responder.stop.set)
        listener = B.Listener()
        t = time.monotonic()
        B.listen(kw.pop("seconds", 3), listener, addresses=["127.0.0.1"], group=responder.group, **kw)
        return listener, time.monotonic() - t, responder

    def test_the_questions_go_out_and_the_replies_come_back_and_it_stops_when_the_answer_is_quiet(self):
        packets = [p for dev in ground_truth() for p in apple_tv_packets(dev)]
        listener, took, responder = self.run_listen(packets, min_seconds=0.3, quiet=0.3, seconds=3)
        self.assertEqual([d["name"] for d in B.lean_devices(listener, "/nonexistent")["devices"]],
                         [d["name"] for d in ground_truth()])
        self.assertLess(took, 1.5)
        self.assertGreaterEqual(responder.questions, 3)    # one round is three messages

    def test_silence_lasts_until_the_time_is_up_and_the_answer_is_empty(self):
        listener, took, _ = self.run_listen([], seconds=0.8, min_seconds=0.2, quiet=0.2)
        self.assertEqual(B.lean_devices(listener, "/nonexistent")["devices"], [])
        self.assertLess(took, 1.5)

    def test_it_never_stops_before_the_minimum_time(self):
        _, took, _ = self.run_listen([], seconds=3, min_seconds=0.6, quiet=0.1)
        self.assertGreaterEqual(took, 0.6)

    def test_the_sockets_are_closed_when_it_ends(self):
        before = len(os.listdir("/dev/fd")) if os.path.isdir("/dev/fd") else None
        self.run_listen([], seconds=0.3, min_seconds=0.1, quiet=0.1)
        if before is not None:
            self.assertLessEqual(len(os.listdir("/dev/fd")), before + 2)    # the responder's own socket is the only new one


class Exit(unittest.TestCase):
    def test_the_script_prints_one_flushed_json_line_and_exits_with_the_code_without_the_interpreter_teardown(self):
        for argv, code, ok in (([], 1, False), (["play", "--id", "7EB515824213", "--url", "http://evil.example/x.mp4"], 1, False)):
            out = subprocess.run([sys.executable, "-I", os.path.join(HERE, "atv_bridge.py"), *argv], capture_output=True, text=True, timeout=30)
            lines = out.stdout.splitlines()
            self.assertEqual((out.returncode, len(lines), json.loads(lines[0])["ok"]), (code, 1, ok), out.stderr)
            self.assertEqual(out.stderr, "")


class Hygiene(unittest.TestCase):
    def test_the_bridge_never_saves_the_pairing_file_and_never_uses_a_shell(self):
        with open(os.path.join(HERE, "atv_bridge.py"), encoding="utf-8") as fh:
            src = fh.read()
        self.assertNotIn("storage.save", src)
        self.assertNotIn("shell=True", src)
        self.assertNotIn("import subprocess", src)
        self.assertNotIn("os.system", src)


if __name__ == "__main__":
    unittest.main()
