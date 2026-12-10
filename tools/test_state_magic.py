#!/usr/bin/env python3
"""Tests for the shared magic-mode preset routes of tools/state_service.py (issue #88).
Run: python3 -I tools/test_state_magic.py

@pocTriage: committed unittest suite; localhost ephemeral port only, a temp state dir,
no network, no Pi. The caps are patched small where a test would otherwise need 2000 writes.
"""
import http.client
import json
import os
import shutil
import sys
import tempfile
import threading
import unittest
from unittest import mock
from urllib.parse import quote

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)  # -I drops the script dir from sys.path; add it back on purpose
import state_service as S  # noqa: E402
import test_state_service as T  # noqa: E402  (TempRoot, Clock, quiet: one source)

VIDEO = "TV Shows/Bluey/Season 1/Bluey - S01E04 - Daddy Robot.mp4"

# The shape cutout's SettingsPreset really has (cutout/src/settings.ts): a label and up to four
# groups, every group with all its fields. 477 bytes serialised (compact, sorted keys).
REAL_PRESET = {
    "label": "Space helmet",
    "values": {
        "cutout": {"enabled": True, "backgroundColor": "#000000", "backgroundOpacity": 0,
                   "personOpacity": 1, "mirror": False},
        "filters": {"brightness": 1.1, "contrast": 1, "saturation": 1.25, "hueRotation": -12,
                    "grayscale": 0, "sepia": 0, "invert": 0, "blur": 0.5,
                    "tintColor": "#3366ff", "tintAmount": 0.2},
        "frame": {"x": 0.35, "y": 0.4, "width": 0.3, "height": 0.6, "shape": "free", "fit": "cover",
                  "focusX": 0.5, "focusY": 0.5, "zoom": 1},
        "segmenter": {"edgeLo": 0.35, "edgeHi": 0.75, "feather": 0},
    },
}


_REAL = object()


def kf(t, preset=_REAL):
    return {"t": t, "preset": REAL_PRESET if preset is _REAL else preset}


def body(*kfs):
    return {"keyframes": list(kfs)}


class MagicStore(T.TempRoot):
    def test_real_preset_is_far_under_the_cap(self):
        n = len(json.dumps(REAL_PRESET, sort_keys=True, separators=(",", ":")))
        self.assertEqual(n, 477)
        self.assertGreaterEqual(S.MAX_PRESET_BYTES, 4 * n)

    def test_empty_by_default_and_round_trip(self):
        st = self.store()
        self.assertEqual(st.get_presets(VIDEO), {"video": VIDEO, "keyframes": []})
        r = st.put_presets(VIDEO, body(kf(12.5), kf(0)))
        self.assertEqual(r["video"], VIDEO)
        self.assertEqual([k["t"] for k in r["keyframes"]], [0, 12.5])          # the service sorts
        self.assertEqual(st.get_presets(VIDEO), r)
        self.assertEqual(st.get_presets("Movies/Up.mp4")["keyframes"], [])     # another video is untouched

    def test_put_replaces_and_empty_removes(self):
        st = self.store()
        st.put_presets(VIDEO, body(kf(0), kf(10), kf(20)))
        st.put_presets(VIDEO, body(kf(5)))
        self.assertEqual([k["t"] for k in st.get_presets(VIDEO)["keyframes"]], [5])   # no merge
        st.put_presets(VIDEO, body())
        self.assertEqual(st.get_presets(VIDEO)["keyframes"], [])
        self.assertEqual(self.read_file()["videos"], {})
        st.put_presets(VIDEO, body())                                                  # removing nothing is fine
        self.assertEqual(self.read_file()["rev"], 3)

    def read_file(self):
        with open(os.path.join(self.root, "magic-presets.json"), "rb") as f:
            return json.loads(f.read().decode("ascii"))

    def test_unchanged_put_writes_nothing_and_true_is_not_one(self):
        st = self.store()
        st.put_presets(VIDEO, body(kf(1, {"a": 1})))
        self.assertEqual(self.read_file()["rev"], 1)
        st.put_presets(VIDEO, body(kf(1, {"a": 1})))
        self.assertEqual(self.read_file()["rev"], 1)
        st.put_presets(VIDEO, body(kf(1, {"a": True})))   # 1 == True in Python; on the wire they differ
        self.assertEqual(self.read_file()["rev"], 2)
        self.assertIs(st.get_presets(VIDEO)["keyframes"][0]["preset"]["a"], True)

    def test_video_rules(self):
        st = self.store()
        good = ["Movies/Up.mp4", VIDEO, "Wait... what.mp4", "Films/Amélie.mp4", "a" * 512,
                "x/.hidden", "dir.d/file", "Movies/Up (2009)/Up.mp4"]
        for v in good:
            st.put_presets(v, body(kf(0)))
            self.assertEqual(len(st.get_presets(v)["keyframes"]), 1, v)
        bad = ["", "a" * 513, "../x", "a/../b", "a/..", "./a", "a/./b", ".", "..", "/media/Movies/Up.mp4",
               "/Movies/Up.mp4", "Movies/", "a//b", "a\\b", "a\x00b", "a\nb", "a\tb", "a\x7fb", "a\x1fb",
               "a\ud800b", "a​b", None, 5, ["a"], {"a": 1}]
        for v in bad:
            with self.assertRaises(S.ValidationError, msg=repr(v)):
                st.put_presets(v, body(kf(0)))
            with self.assertRaises(S.ValidationError, msg=repr(v)):
                st.get_presets(v)
        self.assertEqual(len(self.read_file()["videos"]), len(good))               # nothing from the bad list got in

    def test_t_rules(self):
        st = self.store()
        for t in (0, 0.0, 1, 0.001, 86399.999, 86400, 86400.0):
            st.put_presets(VIDEO, body(kf(t)))
        for t in (-1, -0.001, -0.0, 86400.001, 86401, True, False, "5", None, [1], {"t": 1}, 1e999, -1e999, 10 ** 400):
            with self.assertRaises(S.ValidationError, msg=repr(t)):
                st.put_presets(VIDEO, body(kf(t)))
        self.assertEqual(st.get_presets(VIDEO)["keyframes"][0]["t"], 86400.0)       # the last good write stands

    def test_sorted_and_duplicates_are_refused(self):
        st = self.store()
        r = st.put_presets(VIDEO, body(kf(30), kf(2.5), kf(0), kf(10)))
        self.assertEqual([k["t"] for k in r["keyframes"]], [0, 2.5, 10, 30])
        for dup in (body(kf(5), kf(5)), body(kf(5), kf(1), kf(5.0)), body(kf(0), kf(0.0))):
            with self.assertRaises(S.ValidationError):
                st.put_presets(VIDEO, dup)
        self.assertEqual([k["t"] for k in st.get_presets(VIDEO)["keyframes"]], [0, 2.5, 10, 30])

    def test_keyframe_list_rules(self):
        st = self.store()
        st.put_presets(VIDEO, body(*[kf(i) for i in range(64)]))                     # exactly the cap
        self.assertEqual(len(st.get_presets(VIDEO)["keyframes"]), 64)
        with self.assertRaises(S.ValidationError):
            st.put_presets(VIDEO, body(*[kf(i) for i in range(65)]))
        self.assertEqual(len(st.get_presets(VIDEO)["keyframes"]), 64)               # refused whole, old list stands
        bad_bodies = [
            None, [], "x", 5, {}, {"keyframes": None}, {"keyframes": {}}, {"keyframes": "x"},
            {"keyframes": [], "extra": 1}, {"keyframe": []},
            body({"t": 1}), body({"preset": {"a": 1}}), body({"t": 1, "preset": {"a": 1}, "extra": 0}),
            body(5), body(None), body([1, {"a": 1}]),
        ]
        for b in bad_bodies:
            with self.assertRaises(S.ValidationError, msg=repr(b)):
                st.put_presets(VIDEO, b)

    def test_preset_rules(self):
        st = self.store()
        good = [REAL_PRESET, {"a": 1}, {"a": None}, {"a": "x" * 200}, {"a": {"b": {"c": {"d": 1}}}},     # 4 levels
                {"k%d" % i: i for i in range(16)}, {"a.b_c-D": 1.5}, {"a": -3}, {"a": 2 ** 53}]
        for p in good:
            st.put_presets(VIDEO, body(kf(0, p)))
            self.assertEqual(st.get_presets(VIDEO)["keyframes"][0]["preset"], p)
        bad = [{}, [], [1], "x", 5, None, True, {"a": [1]}, {"a": []}, {"a": {}}, {"a": "x" * 201},
               {"a": {"b": {"c": {"d": {"e": 1}}}}},                    # 5 levels
               {"k%d" % i: i for i in range(17)},                       # 17 members
               {"": 1}, {"a b": 1}, {"a/b": 1}, {"a" * 33: 1}, {"é": 1}, {"a": "\ud800"},
               {"a": 2 ** 53 + 1}, {"a": 10 ** 400}, {"a": 1e999}, {"a": {"b": [1]}}]
        for p in bad:
            with self.assertRaises(S.ValidationError, msg=repr(p)):
                st.put_presets(VIDEO, body(kf(0, p)))

    def test_preset_byte_cap(self):
        st = self.store()

        def of(n):   # n members of 200 characters each: about 208 bytes serialised per member
            return {"k%d" % i: "x" * 200 for i in range(n)}
        self.assertLessEqual(len(json.dumps(of(9), sort_keys=True, separators=(",", ":"))), S.MAX_PRESET_BYTES)
        self.assertGreater(len(json.dumps(of(10), sort_keys=True, separators=(",", ":"))), S.MAX_PRESET_BYTES)
        st.put_presets(VIDEO, body(kf(0, of(9))))
        with self.assertRaises(S.ValidationError) as cm:
            st.put_presets(VIDEO, body(kf(1, of(10))))
        self.assertIn("keyframes[0].preset", str(cm.exception))
        self.assertEqual(len(st.get_presets(VIDEO)["keyframes"]), 1)

    def test_validation_names_the_keyframe(self):
        st = self.store()
        with self.assertRaises(S.ValidationError) as cm:
            st.put_presets(VIDEO, body(kf(0), kf(1), {"t": 2, "preset": {"a": [1]}}))
        self.assertIn("keyframes[2].preset", str(cm.exception))
        with self.assertRaises(S.ValidationError) as cm:
            st.put_presets(VIDEO, body(kf(0), kf(-5)))
        self.assertIn("keyframes[1].t", str(cm.exception))

    def test_video_cap(self):
        with mock.patch.object(S, "MAX_MAGIC_VIDEOS", 3):
            st = self.store()
            for i in range(3):
                st.put_presets("v/%d.mp4" % i, body(kf(0)))
            with self.assertRaises(S.ApiError) as cm:
                st.put_presets("v/new.mp4", body(kf(0)))
            self.assertEqual(cm.exception.status, 409)
            self.assertEqual(st.get_presets("v/new.mp4")["keyframes"], [])
            st.put_presets("v/1.mp4", body(kf(0), kf(5)))                        # replacing one at the cap is fine
            st.put_presets("v/new.mp4", body())                                  # an empty list for a new video is a no-op
            st.put_presets("v/0.mp4", body())                                    # emptying one frees its slot
            st.put_presets("v/new.mp4", body(kf(0)))
            self.assertEqual(sorted(self.read_file()["videos"]), ["v/1.mp4", "v/2.mp4", "v/new.mp4"])

    def test_total_size_cap(self):
        with mock.patch.object(S, "MAX_MAGIC_BYTES", 1500):
            st = self.store()
            st.put_presets("a.mp4", body(kf(0), kf(1)))                          # about 1.0 KB: a second video of that size will not fit
            with self.assertRaises(S.ApiError) as cm:
                st.put_presets("b.mp4", body(kf(0), kf(1)))
            self.assertEqual(cm.exception.status, 409)
            self.assertEqual(list(self.read_file()["videos"]), ["a.mp4"])
            self.assertEqual(self.read_file()["rev"], 1)
            st.put_presets("a.mp4", body(kf(0)))                                 # shrinking is always allowed
            st.put_presets("b.mp4", body(kf(0)))

    def test_survives_restart_and_is_ascii_on_disk(self):
        st = self.store()
        v = "Films/Amélie ☃.mp4"
        st.put_presets(v, body(kf(3, {"label": "café \U0001F98A"})))
        with open(os.path.join(self.root, "magic-presets.json"), "rb") as f:
            raw = f.read()
        raw.decode("ascii")                                                      # raises if not ASCII
        again = self.store()
        self.assertEqual(again.get_presets(v)["keyframes"][0]["preset"]["label"], "café \U0001F98A")
        self.assertEqual(self.read_file()["rev"], 1)
        # the reply to a PUT is byte-identical to the reply after a restart (members come back sorted by name)
        put_reply = self.store().put_presets("m.mp4", body(kf(2, {"z": 1, "a": {"y": 2, "b": 3}})))
        self.assertEqual(json.dumps(put_reply), json.dumps(self.store().get_presets("m.mp4")))
        again.put_presets(v, body(kf(4, {"a": 1})))
        self.assertEqual(self.store().get_presets(v)["keyframes"][0]["t"], 4)

    def test_other_state_is_untouched(self):
        st = self.store()
        st.put_profile("mia", T.GOOD)
        st.merge("mia", {"entries": {"fav:A": {"v": True, "at": T.NOW}}})
        before = st.get_state("mia")
        st.put_presets(VIDEO, body(kf(0)))
        self.assertEqual(st.get_state("mia"), before)
        self.assertEqual(st.health(), {"ok": True, "version": 1, "profiles": 1})

    # -- recovery: the same ladder as the profile files --
    def test_truncated_file_is_moved_aside_and_prev_restored(self):
        st = self.store()
        st.put_presets("a.mp4", body(kf(0)))
        st.put_presets("b.mp4", body(kf(1)))
        path = os.path.join(self.root, "magic-presets.json")
        with open(path, "r+b") as f:
            f.truncate(20)
        again = self.store()
        self.assertEqual(sorted(self.read_file()["videos"]), ["a.mp4"])             # the copy from before the last write
        self.assertEqual(len(again.get_presets("a.mp4")["keyframes"]), 1)
        self.assertEqual(again.get_presets("b.mp4")["keyframes"], [])
        self.assertTrue([n for n in os.listdir(self.root) if n.startswith("magic-presets.json.corrupt-")])
        again.put_presets("b.mp4", body(kf(2)))                                      # and it keeps working
        self.assertEqual(self.store().get_presets("b.mp4")["keyframes"][0]["t"], 2)

    def test_daily_snapshot_covers_the_file(self):
        st = self.store()
        st.put_presets("a.mp4", body(kf(0)))
        self.clock.ms += T.DAY
        st.put_presets("b.mp4", body(kf(1)))                                         # first write of day 2: snapshot first
        days = sorted(os.listdir(os.path.join(self.root, "snapshots")))
        self.assertEqual(len(days), 2)
        self.assertTrue(os.path.isfile(os.path.join(self.root, "snapshots", days[-1], "magic-presets.json")))
        path = os.path.join(self.root, "magic-presets.json")
        os.unlink(path + ".prev")
        with open(path, "wb") as f:
            f.write(b'{"version":1,"rev":')
        again = self.store()
        self.assertEqual(len(again.get_presets("a.mp4")["keyframes"]), 1)           # from the day-2 snapshot
        self.assertEqual(again.get_presets("b.mp4")["keyframes"], [])

    def test_a_file_that_breaks_the_rules_is_never_served(self):
        st = self.store()
        st.put_presets("a.mp4", body(kf(0)))
        st.put_presets("a.mp4", body(kf(0), kf(1)))
        path = os.path.join(self.root, "magic-presets.json")
        bad_docs = [
            {"version": 1, "rev": 5, "videos": {"a.mp4": [{"t": 9, "preset": {"a": 1}}, {"t": 1, "preset": {"a": 1}}]}},  # unsorted
            {"version": 1, "rev": 5, "videos": {"a.mp4": []}},                                                            # empty list
            {"version": 1, "rev": 5, "videos": {"../a.mp4": [{"t": 1, "preset": {"a": 1}}]}},                             # bad path
            {"version": 1, "rev": 5, "videos": {"a.mp4": [{"t": 1, "preset": {"a": [1]}}]}},                              # array
            {"version": 1, "rev": 5, "videos": {"a.mp4": [{"t": -1, "preset": {"a": 1}}]}},                               # bad t
            {"version": 2, "rev": 5, "videos": {}},
            {"version": 1, "rev": 5, "videos": [], "extra": 1},
        ]
        for doc in bad_docs:
            with open(path, "wb") as f:
                f.write(json.dumps(doc).encode())
            again = self.store()
            self.assertEqual([k["t"] for k in again.get_presets("a.mp4")["keyframes"]], [0], json.dumps(doc))  # .prev stands in
            again.put_presets("a.mp4", body(kf(0), kf(1)))   # leave a good file and a good .prev for the next round

    def test_stale_tmp_files_are_cleaned_at_start(self):
        self.store().put_presets("a.mp4", body(kf(0)))
        junk = os.path.join(self.root, ".magic-presets.json.tmp-1-2")
        with open(junk, "wb") as f:
            f.write(b"half")
        self.store()
        self.assertFalse(os.path.exists(junk))

    # -- concurrency --
    def test_concurrent_puts_leave_valid_json(self):
        st = self.store()
        errors = []

        def work(t):
            try:
                for i in range(20):
                    st.put_presets("shared.mp4", body(kf(t), kf(100 + i)))         # eight writers on one video
                    st.put_presets("own-%d.mp4" % t, body(kf(i)))                  # and one video each
            except Exception as e:  # pragma: no cover
                errors.append(e)
        threads = [threading.Thread(target=work, args=(t,)) for t in range(8)]
        for th in threads:
            th.start()
        for th in threads:
            th.join()
        self.assertEqual(errors, [])
        doc = self.read_file()
        S.validate_magic_doc(doc)
        self.assertEqual(len(doc["videos"]), 9)
        ts = [k["t"] for k in doc["videos"]["shared.mp4"]]
        self.assertEqual(len(ts), 2)                                                  # one writer's whole list, never a mix
        self.assertIn(ts[0], range(8))
        self.assertEqual(ts[1], 119)
        for t in range(8):
            self.assertEqual(doc["videos"]["own-%d.mp4" % t][0]["t"], 19)
        self.assertEqual(self.store().get_presets("shared.mp4")["keyframes"], doc["videos"]["shared.mp4"])
        self.assertEqual([n for n in os.listdir(self.root) if ".tmp-" in n], [])


class MagicHttp(T.TempRoot):
    def setUp(self):
        super().setUp()
        self.logs = []
        self.st = S.Store(self.root, clock_ms=self.clock, log=self.logs.append)
        self.server = S.make_server(self.st, "127.0.0.1", 0)
        self.port = self.server.server_address[1]
        threading.Thread(target=self.server.serve_forever, daemon=True).start()
        self.addCleanup(self.stop)

    def stop(self):
        self.server.shutdown()
        self.server.server_close()

    def call(self, method, path, body=None, headers=None, raw=None):
        c = http.client.HTTPConnection("127.0.0.1", self.port, timeout=5)
        data = raw if raw is not None else (None if body is None else json.dumps(body).encode())
        c.request(method, path, body=data, headers=headers or {})
        r = c.getresponse()
        payload = r.read()
        c.close()
        return r.status, json.loads(payload.decode()), r

    @staticmethod
    def url(video=VIDEO, prefix="/state"):
        return "%s/v1/magic/presets?video=%s" % (prefix, quote(video, safe=""))

    def test_put_then_get(self):
        status, reply, r = self.call("GET", self.url())
        self.assertEqual((status, reply), (200, {"video": VIDEO, "keyframes": []}))
        self.assertEqual(r.getheader("Cache-Control"), "no-store")
        self.assertTrue(r.getheader("Content-Type").startswith("application/json"))
        status, reply, _ = self.call("PUT", self.url(), body(kf(20), kf(0)))
        self.assertEqual(status, 200)
        self.assertEqual(reply, {"video": VIDEO, "keyframes": [kf(0), kf(20)]})
        self.assertEqual(self.call("GET", self.url())[1], reply)
        self.assertEqual(self.call("GET", self.url(prefix=""))[1], reply)           # the nginx-stripped form
        self.assertEqual(self.call("GET", self.url("Movies/Up.mp4"))[1]["keyframes"], [])
        status, reply, _ = self.call("PUT", self.url(), body())
        self.assertEqual((status, reply["keyframes"]), (200, []))
        self.assertEqual(self.call("GET", self.url())[1]["keyframes"], [])

    def test_a_video_with_url_special_characters(self):
        v = "Films/Tom & Jerry + friends #1 (50% off) é☃.mp4"
        self.assertEqual(self.call("PUT", self.url(v), body(kf(1)))[0], 200)
        status, reply, _ = self.call("GET", self.url(v))
        self.assertEqual((status, reply["video"], len(reply["keyframes"])), (200, v, 1))

    def test_bad_video_param_is_400(self):
        for q in ("", "?video=", "?other=1", "?video=a&video=b", "?video=..%2Fx", "?video=%2Fmedia%2Fup.mp4",
                  "?video=a%00b", "?video=" + "a" * 513, "?video=%ff%fe", "?video=%C3", "?video=a%ED%A0%80b"):
            for method, b in (("GET", None), ("PUT", body(kf(0)))):
                status, reply, _ = self.call(method, "/state/v1/magic/presets" + q, b)
                self.assertEqual(status, 400, (method, q))
                self.assertIn("error", reply)
        self.assertEqual(self.call("GET", self.url("Movies/Up.mp4"))[1]["keyframes"], [])
        self.assertFalse(os.path.exists(os.path.join(self.root, "magic-presets.json.prev")))

    def test_bad_bodies_are_400_with_a_reason_and_store_nothing(self):
        bad = [
            (body(kf(-1)), "keyframes[0].t"),
            (body(kf(86401)), "keyframes[0].t"),
            (body(kf(0, {"a": [1]})), "keyframes[0].preset"),
            (body(kf(0, {})), "keyframes[0].preset"),
            (body(kf(5), kf(5)), "share t=5"),
            (body(*[kf(i) for i in range(65)]), "at most 64"),
            ({"keyframes": [], "x": 1}, "exactly keyframes"),
            ([], "exactly keyframes"),
            ({"keyframes": [{"t": 1}]}, "exactly t and preset"),
            (body(kf(0, {"label": "x" * 5000})), "keyframes[0].preset"),
        ]
        for b, word in bad:
            status, reply, _ = self.call("PUT", self.url(), b)
            self.assertEqual(status, 400, b)
            self.assertIn(word, reply["error"])
        for raw in (b"", b"not json", b'{"keyframes":', b'{"keyframes":[{"t":NaN,"preset":{"a":1}}]}',
                    b'{"keyframes":[{"t":Infinity,"preset":{"a":1}}]}', b'{"keyframes":[],"keyframes":[]}',
                    b'{"keyframes":[{"t":1,"preset":{"a":1,"a":2}}]}', b"\xff\xfe", b"[" * 5000):
            status, reply, _ = self.call("PUT", self.url(), raw=raw)
            self.assertEqual(status, 400, raw[:30])
        self.assertEqual(self.call("GET", self.url())[1]["keyframes"], [])
        self.assertFalse(os.path.exists(os.path.join(self.root, "magic-presets.json")))

    def test_status_codes_around_the_route(self):
        for method in ("POST", "DELETE", "PATCH", "HEAD"):
            c = http.client.HTTPConnection("127.0.0.1", self.port, timeout=5)
            c.request(method, self.url())
            r = c.getresponse()
            r.read()
            c.close()
            self.assertEqual((method, r.status, r.getheader("Allow")), (method, 405, "GET, PUT"))
        # no Content-Length on a PUT
        c = http.client.HTTPConnection("127.0.0.1", self.port, timeout=5)
        c.putrequest("PUT", self.url())
        c.endheaders()
        r = c.getresponse()
        r.read()
        c.close()
        self.assertEqual(r.status, 411)
        # over the 64 KB body limit (the 64 keyframes of one video fit when each is about 1 KB)
        big = json.dumps(body(*[kf(i, {"a": "x" * 200, "b": {"c": "y" * 200, "d": "z" * 200, "e": "w" * 200}})
                                for i in range(64)])).encode()
        self.assertLess(len(big), S.MAX_BODY)
        self.assertEqual(self.call("PUT", self.url(), raw=big)[0], 200)
        status, reply, _ = self.call("PUT", self.url(), raw=big + b" " * S.MAX_BODY)
        self.assertEqual(status, 413)
        self.assertEqual(len(self.call("GET", self.url())[1]["keyframes"]), 64)
        self.assertEqual(self.call("GET", "/state/v1/magic/other")[0], 404)
        self.assertEqual(self.call("GET", "/state/v1/magic/presets/x")[0], 404)

    def test_cross_origin_write_is_refused_same_origin_passes(self):
        host = "127.0.0.1:%d" % self.port
        status, _, _ = self.call("PUT", self.url(), body(kf(0)), headers={"Origin": "http://evil.example"})
        self.assertEqual(status, 403)
        self.assertEqual(self.call("GET", self.url())[1]["keyframes"], [])
        status, _, _ = self.call("PUT", self.url(), body(kf(0)), headers={"Origin": "http://" + host})
        self.assertEqual(status, 200)

    def test_cap_over_http(self):
        with mock.patch.object(S, "MAX_MAGIC_VIDEOS", 2):
            for i in range(2):
                self.assertEqual(self.call("PUT", self.url("v/%d.mp4" % i), body(kf(0)))[0], 200)
            status, reply, _ = self.call("PUT", self.url("v/2.mp4"), body(kf(0)))
            self.assertEqual(status, 409)
            self.assertIn("full", reply["error"])
            self.assertEqual(self.call("PUT", self.url("v/1.mp4"), body(kf(9)))[0], 200)

    def test_two_concurrent_puts_leave_valid_json(self):
        a = json.dumps(body(*[kf(i, {"w": "a"}) for i in range(40)])).encode()
        b = json.dumps(body(*[kf(i, {"w": "b"}) for i in range(40)])).encode()
        results = []

        def fire(raw):
            results.append(self.call("PUT", self.url(), raw=raw)[0])
        for _ in range(10):
            ts = [threading.Thread(target=fire, args=(a,)), threading.Thread(target=fire, args=(b,))]
            for th in ts:
                th.start()
            for th in ts:
                th.join()
            with open(os.path.join(self.root, "magic-presets.json"), "rb") as f:
                doc = json.loads(f.read().decode("ascii"))
            S.validate_magic_doc(doc)
            ws = {k["preset"]["w"] for k in doc["videos"][VIDEO]}
            self.assertEqual(len(ws), 1)                                             # one whole list, never a mix
        self.assertEqual(results, [200] * 20)

    def test_the_log_never_carries_the_video(self):
        self.call("PUT", self.url(), body(kf(0)))
        self.call("GET", self.url())
        text = "\n".join(self.logs)
        self.assertIn("PUT /state/v1/magic/presets 200", text)
        self.assertNotIn("Bluey", text)
        self.assertNotIn("video=", text)


if __name__ == "__main__":
    unittest.main(verbosity=1)
