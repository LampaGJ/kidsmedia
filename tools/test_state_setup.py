#!/usr/bin/env python3
"""Tests for the setup-progress routes of tools/state_service.py (issue #54).
Run: python3 -I tools/test_state_setup.py

@pocTriage: committed unittest suite; injected clock, localhost ephemeral port only,
a temp web root with a fake CA, no network, no Pi.
"""
import http.client
import json
import os
import shutil
import sys
import tempfile
import threading
import unittest

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)  # -I drops the script dir from sys.path; add it back on purpose
import state_service as S  # noqa: E402
import test_state_service as T  # noqa: E402  (Net, Clock, IP/MAC constants: one source)

HOUR = 3600 * 1000
PROFILE_BYTES = b"<?xml version='1.0'?><plist>fake mobileconfig</plist>"
CRT_BYTES = b"-----BEGIN CERTIFICATE-----\nfake\n-----END CERTIFICATE-----\n"
IP_A, IP_B = "10.1.2.3", "10.1.2.4"   # no ARP row: routed clients, keyed by IP


class SetupHttp(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.mkdtemp(prefix="kidssetup-test-")
        self.addCleanup(shutil.rmtree, self.tmp, True)
        self.root = os.path.join(self.tmp, "state")
        os.mkdir(self.root)
        self.web = os.path.join(self.tmp, "web")
        os.makedirs(os.path.join(self.web, "ca"))
        self.write_ca()
        self.clock = T.Clock()
        self.net = T.Net()
        self.logs = []
        self.st = S.Store(self.root, clock_ms=self.clock, log=self.logs.append,
                          net_tables=self.net, web_root=self.web)
        self.server = S.make_server(self.st, "127.0.0.1", 0)
        self.port = self.server.server_address[1]
        threading.Thread(target=self.server.serve_forever, daemon=True).start()
        self.addCleanup(self.stop)

    def write_ca(self):
        with open(os.path.join(self.web, "ca", "KidsMedia-Local-CA.mobileconfig"), "wb") as f:
            f.write(PROFILE_BYTES)
        with open(os.path.join(self.web, "ca", "KidsMedia-Local-CA.crt"), "wb") as f:
            f.write(CRT_BYTES)

    def stop(self):
        self.server.shutdown()
        self.server.server_close()

    def raw(self, method, path, ip=IP_A, headers=None, body=None):
        h = dict(headers or {})
        if ip:
            h["X-Real-IP"] = ip
        c = http.client.HTTPConnection("127.0.0.1", self.port, timeout=5)
        c.request(method, path, body=body, headers=h)
        r = c.getresponse()
        data = r.read()
        c.close()
        return r.status, data, r

    def call(self, method, path, **kw):
        status, data, r = self.raw(method, path, **kw)
        return status, json.loads(data.decode()), r

    def status(self, ip=IP_A):
        return self.call("GET", "/state/v1/setup/status", ip=ip)[1]

    def test_fresh_device_is_all_false(self):
        status, body, r = self.call("GET", "/state/v1/setup/status")
        self.assertEqual(status, 200)
        self.assertEqual(body, {"v": 1, "shortcut": False, "profile": False, "trusted": False,
                                "at": {"shortcut": None, "profile": None, "trusted": None}})
        self.assertEqual(r.getheader("Cache-Control"), "no-store")
        self.assertTrue(r.getheader("Content-Type").startswith("application/json"))

    def test_profile_get_serves_and_records(self):
        status, data, r = self.raw("GET", "/state/v1/setup/profile")
        self.assertEqual((status, data), (200, PROFILE_BYTES))
        self.assertEqual(r.getheader("Content-Type"), "application/x-apple-aspen-config")
        self.assertEqual(r.getheader("Cache-Control"), "no-cache")
        self.assertIsNone(r.getheader("Content-Disposition"))
        s = self.status()
        self.assertTrue(s["profile"])
        self.assertEqual(s["at"]["profile"], T.NOW)
        self.assertFalse(s["shortcut"] or s["trusted"])

    def test_profile_head_does_not_record_and_crt_never_records(self):
        status, data, r = self.raw("HEAD", "/state/v1/setup/profile")
        self.assertEqual((status, data), (200, b""))
        self.assertEqual(r.getheader("Content-Type"), "application/x-apple-aspen-config")
        self.assertEqual(r.getheader("Content-Length"), str(len(PROFILE_BYTES)))
        self.assertFalse(self.status()["profile"])
        status, data, r = self.raw("GET", "/state/v1/setup/profile.crt")
        self.assertEqual((status, data), (200, CRT_BYTES))
        self.assertEqual(r.getheader("Content-Type"), "application/x-x509-ca-cert")
        self.assertIsNone(r.getheader("Content-Disposition"))
        self.assertFalse(self.status()["profile"])

    def test_missing_file_is_404_json_and_records_nothing(self):
        os.unlink(os.path.join(self.web, "ca", "KidsMedia-Local-CA.mobileconfig"))
        status, body, _ = self.call("GET", "/state/v1/setup/profile")
        self.assertEqual((status, body), (404, {"error": "not found"}))
        self.assertFalse(self.status()["profile"])

    def test_seen_shortcut_records_on_get_and_post(self):
        status, body, _ = self.call("GET", "/state/v1/setup/seen?step=shortcut")
        self.assertEqual((status, body), (200, {"v": 1, "recorded": True}))
        self.assertTrue(self.status()["shortcut"])
        self.clock.ms += 5000
        status, body, _ = self.call("POST", "/state/v1/setup/seen?step=shortcut", body=b"")
        self.assertEqual((status, body), (200, {"v": 1, "recorded": True}))
        self.assertEqual(self.status()["at"]["shortcut"], T.NOW + 5000)

    def test_seen_post_skips_origin_check_and_drains_a_body(self):
        status, body, _ = self.call("POST", "/state/v1/setup/seen?step=shortcut",
                                    headers={"Origin": "https://evil.example", "Host": "kidsmedia.local"},
                                    body=b"x" * 100)
        self.assertEqual((status, body["recorded"]), (200, True))

    def test_seen_post_body_limit(self):
        status, body, _ = self.call("POST", "/state/v1/setup/seen?step=shortcut",
                                    body=b"x" * (S.MAX_BODY + 1))
        self.assertEqual(status, 413)
        self.assertFalse(self.status()["shortcut"])

    def test_trust_over_http_does_not_record_over_https_does(self):
        for hdrs in ({}, {"X-Forwarded-Proto": "http"}):
            status, body, _ = self.call("GET", "/state/v1/setup/seen?step=trust", headers=hdrs)
            self.assertEqual((status, body), (200, {"v": 1, "recorded": False}))
        self.assertFalse(self.status()["trusted"])
        status, body, _ = self.call("GET", "/state/v1/setup/seen?step=trust",
                                    headers={"X-Forwarded-Proto": "https"})
        self.assertEqual((status, body), (200, {"v": 1, "recorded": True}))
        self.assertTrue(self.status()["trusted"])

    def test_bad_or_missing_or_repeated_step_is_400(self):
        for q in ("?step=nope", "?step=profile", "?step=", "", "?step=shortcut&step=trust"):
            status, body, _ = self.call("GET", "/state/v1/setup/seen" + q)
            self.assertEqual(status, 400, q)
            self.assertIn("error", body)
        self.assertEqual(self.status()["at"], {"shortcut": None, "profile": None, "trusted": None})

    def test_unknown_setup_path_and_wrong_method(self):
        self.assertEqual(self.call("GET", "/state/v1/setup/nope")[0], 404)
        self.assertEqual(self.call("GET", "/state/v1/setup")[0], 404)
        status, _, r = self.call("POST", "/state/v1/setup/status", body=b"")
        self.assertEqual((status, r.getheader("Allow")), (405, "GET"))
        self.assertEqual(self.call("PUT", "/state/v1/setup/seen?step=shortcut", body=b"")[0], 405)

    def test_two_devices_are_isolated(self):
        self.call("GET", "/state/v1/setup/seen?step=shortcut", ip=IP_A)
        self.raw("GET", "/state/v1/setup/profile", ip=IP_B)
        a, b = self.status(IP_A), self.status(IP_B)
        self.assertEqual((a["shortcut"], a["profile"]), (True, False))
        self.assertEqual((b["shortcut"], b["profile"]), (False, True))

    def test_arp_resolved_device_keeps_its_facts_across_ip_change(self):
        self.net.set((T.IP1, T.M1))
        self.call("GET", "/state/v1/setup/seen?step=shortcut", ip=T.IP1)
        self.net.set((T.IP2, T.M1))   # same MAC, new address
        self.assertTrue(self.status(T.IP2)["shortcut"])
        self.assertFalse(self.status(IP_A)["shortcut"])

    def test_no_real_ip_header_is_one_shared_local_device(self):
        self.call("GET", "/state/v1/setup/seen?step=shortcut", ip=None)
        self.assertTrue(self.status(None)["shortcut"])
        self.assertFalse(self.status(IP_A)["shortcut"])

    def test_expires_24h_after_last_write(self):
        self.call("GET", "/state/v1/setup/seen?step=shortcut")
        self.clock.ms += 23 * HOUR
        self.call("GET", "/state/v1/setup/seen?step=trust", headers={"X-Forwarded-Proto": "https"})
        self.clock.ms += 23 * HOUR   # 46 h after the first write, 23 h after the last
        s = self.status()
        self.assertTrue(s["shortcut"] and s["trusted"])
        self.clock.ms += HOUR + 1    # 24 h after the last write
        self.assertEqual(self.status()["at"], {"shortcut": None, "profile": None, "trusted": None})
        self.assertEqual(len(self.st.setup._devices), 0)

    def test_cap_of_64_devices_evicts_the_oldest(self):
        for i in range(64):
            self.call("GET", "/state/v1/setup/seen?step=shortcut", ip="10.9.0.%d" % (i + 1))
            self.clock.ms += 1000
        self.assertEqual(len(self.st.setup._devices), 64)
        self.call("GET", "/state/v1/setup/seen?step=shortcut", ip="10.9.1.1")   # the 65th
        self.assertEqual(len(self.st.setup._devices), 64)
        self.assertFalse(self.status("10.9.0.1")["shortcut"])      # the oldest write went
        self.assertTrue(self.status("10.9.0.2")["shortcut"])
        self.assertTrue(self.status("10.9.1.1")["shortcut"])

    def test_cap_rewrite_refreshes_age(self):
        for i in range(64):
            self.call("GET", "/state/v1/setup/seen?step=shortcut", ip="10.9.0.%d" % (i + 1))
            self.clock.ms += 1000
        self.call("GET", "/state/v1/setup/seen?step=trust", ip="10.9.0.1",
                  headers={"X-Forwarded-Proto": "https"})   # device 1 is now the newest
        self.call("GET", "/state/v1/setup/seen?step=shortcut", ip="10.9.1.1")
        self.assertTrue(self.status("10.9.0.1")["shortcut"])
        self.assertFalse(self.status("10.9.0.2")["shortcut"])

    def test_replies_and_logs_never_carry_an_ip_or_mac(self):
        self.net.set((T.IP1, T.M1))
        seen = []
        for ip in (IP_A, T.IP1):
            seen.append(self.raw("GET", "/state/v1/setup/seen?step=shortcut", ip=ip))
            seen.append(self.raw("GET", "/state/v1/setup/seen?step=trust", ip=ip,
                                 headers={"X-Forwarded-Proto": "https"}))
            seen.append(self.raw("GET", "/state/v1/setup/status", ip=ip))
            seen.append(self.raw("GET", "/state/v1/setup/profile", ip=ip))
        blob = b"".join(d + str(r.getheaders()).encode() for _, d, r in seen)
        logs = "\n".join(self.logs)
        for needle in (IP_A, T.IP1, T.M1, "10.1.2"):
            self.assertNotIn(needle.encode(), blob)
            self.assertNotIn(needle, logs)
        self.assertIn("setup: shortcut recorded", self.logs)
        self.assertIn("setup: trusted recorded", self.logs)
        self.assertIn("setup: profile recorded", self.logs)

    def test_nothing_is_written_to_the_state_dir(self):
        before = sorted(os.listdir(self.root))
        self.call("GET", "/state/v1/setup/seen?step=shortcut")
        self.raw("GET", "/state/v1/setup/profile")
        self.assertEqual(sorted(os.listdir(self.root)), before)
        for dirpath, _, files in os.walk(self.root):
            for n in files:
                with open(os.path.join(dirpath, n), "rb") as f:
                    self.assertNotIn(b"setup", f.read())

    def test_web_root_defaults_to_env_then_opt(self):
        old = os.environ.pop("KIDSMEDIA_WEB_ROOT", None)
        self.addCleanup(lambda: os.environ.__setitem__("KIDSMEDIA_WEB_ROOT", old) if old else
                        os.environ.pop("KIDSMEDIA_WEB_ROOT", None))
        self.assertEqual(S.Store(self.root, log=T.quiet).web_root, "/opt/kidsmedia/web")
        os.environ["KIDSMEDIA_WEB_ROOT"] = self.web
        self.assertEqual(S.Store(self.root, log=T.quiet).web_root, self.web)


if __name__ == "__main__":
    unittest.main()
