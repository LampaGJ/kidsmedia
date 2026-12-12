#!/usr/bin/env python3
"""Tests for tools/atv_bridge.py. Run: python3 -I tools/test_atv_bridge.py

@pocTriage: committed unittest suite for the Apple TV bridge (issue #105). A stub stands in for pyatv
(patched into atv_bridge._load_pyatv), so no network is opened and no Apple TV is touched.
"""
import asyncio
import io
import json
import os
import sys
import types
import unittest
from contextlib import redirect_stdout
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
    out = io.StringIO()
    with redirect_stdout(out):
        if fake is None:
            rc = B.main(argv)
        else:
            with mock.patch.object(B, "_load_pyatv", fake):
                rc = B.main(argv)
    lines = out.getvalue().splitlines()
    assert len(lines) == 1, lines          # exactly one JSON line, always
    return rc, json.loads(lines[0]), out.getvalue()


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
    def setUp(self):
        for name in ("RETRY_PAUSE_SECONDS",):
            p = mock.patch.object(B, name, 0)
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
