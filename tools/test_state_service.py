#!/usr/bin/env python3
"""Tests for tools/state_service.py. Run: python3 -I tools/test_state_service.py

@pocTriage: committed unittest suite for the kidsmedia-state service; fixed
seeds, injected clock, localhost ephemeral port only, no network, no Pi.
"""
import http.client
import json
import os
import random
import shutil
import sys
import tempfile
import threading
import unittest
from unittest import mock

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)  # -I drops the script dir from sys.path; add it back on purpose
import state_service as S  # noqa: E402

NOW = 1_800_000_000_000  # a fixed "now" in ms (2027-01-15)
DAY = 24 * 3600 * 1000
GOOD = {"name": "Mia", "emoji": "\U0001F98A", "color": "#ffd23f"}


class Clock:
    def __init__(self, ms=NOW):
        self.ms = ms

    def __call__(self):
        return self.ms


def quiet(_msg):
    pass


def canon_state(entries):
    return json.dumps(entries, sort_keys=True)


def random_entries(rng, now):
    pool = ["fav:A", "fav:B", "played:C", "recent:D", "pref:ui", "pref:sort:tv", "fav:E", "played:F"]
    values = [None, True, False, 0, 1, 1.5, "x", "y", "", {"t": 1}, {"t": 2}, {"a": 1, "b": "z"}]
    out = {}
    for k in rng.sample(pool, rng.randint(0, len(pool))):
        out[k] = {"v": rng.choice(values), "at": now + rng.choice([-3 * DAY, -1000, 0, 0, 1000, 5000])}
    return out


class TempRoot(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.mkdtemp(prefix="kidsstate-test-")
        self.addCleanup(shutil.rmtree, self.tmp, True)
        self.root = os.path.join(self.tmp, "kidsmedia")
        os.mkdir(self.root)
        self.clock = Clock()

    def store(self):
        return S.Store(self.root, clock_ms=self.clock, log=quiet)


class MergeLaws(unittest.TestCase):
    def test_commutative_idempotent_associative_on_200_random_sets(self):
        rng = random.Random(20261208)
        for _ in range(200):
            a, b, c = (random_entries(rng, NOW) for _ in range(3))
            ab, _, _ = S.merge_entries(a, b, NOW)
            ba, _, _ = S.merge_entries(b, a, NOW)
            self.assertEqual(canon_state(ab), canon_state(ba))
            again, changed, _ = S.merge_entries(ab, b, NOW)
            self.assertEqual(canon_state(again), canon_state(ab))
            self.assertFalse(changed)
            self.assertEqual(canon_state(S.merge_entries(ab, ab, NOW)[0]), canon_state(ab))
            left = S.merge_entries(S.merge_entries(a, b, NOW)[0], c, NOW)[0]
            right = S.merge_entries(a, S.merge_entries(b, c, NOW)[0], NOW)[0]
            self.assertEqual(canon_state(left), canon_state(right))

    def test_greater_at_wins(self):
        cur = {"fav:A": {"v": "old", "at": NOW - 10}}
        new, changed, _ = S.merge_entries(cur, {"fav:A": {"v": "new", "at": NOW - 5}}, NOW)
        self.assertTrue(changed)
        self.assertEqual(new["fav:A"], {"v": "new", "at": NOW - 5})
        new, changed, _ = S.merge_entries(cur, {"fav:A": {"v": "older", "at": NOW - 20}}, NOW)
        self.assertFalse(changed)
        self.assertEqual(new["fav:A"]["v"], "old")

    def test_tie_goes_to_the_greater_canonical_json(self):
        a = {"fav:A": {"v": "apple", "at": NOW}}
        b = {"fav:A": {"v": "banana", "at": NOW}}
        self.assertEqual(S.merge_entries(a, b, NOW)[0]["fav:A"]["v"], "banana")
        self.assertEqual(S.merge_entries(b, a, NOW)[0]["fav:A"]["v"], "banana")
        # a tie against a tombstone: canonical "null" sorts above any quoted string, so the tombstone wins
        t = {"fav:A": {"v": None, "at": NOW}}
        s = {"fav:A": {"v": "x", "at": NOW}}
        self.assertEqual(S.canon(None), "null")
        self.assertIsNone(S.merge_entries(s, t, NOW)[0]["fav:A"]["v"])
        self.assertIsNone(S.merge_entries(t, s, NOW)[0]["fav:A"]["v"])
        # object members are ordered canonically, so key order never matters
        o1 = {"recent:X": {"v": {"t": 1, "u": 2}, "at": NOW}}
        o2 = {"recent:X": {"v": {"u": 2, "t": 1}, "at": NOW}}
        self.assertFalse(S.merge_entries(o1, o2, NOW)[1])

    def test_tombstones_win_then_expire_after_90_days(self):
        live = {"fav:A": {"v": True, "at": NOW - 10}}
        tomb = {"fav:A": {"v": None, "at": NOW - 5}}
        new, changed, _ = S.merge_entries(live, tomb, NOW)
        self.assertTrue(changed)
        self.assertIn("fav:A", new)
        self.assertIsNone(new["fav:A"]["v"])
        # resurrect with a later write
        new, _, _ = S.merge_entries(new, {"fav:A": {"v": True, "at": NOW}}, NOW)
        self.assertTrue(new["fav:A"]["v"])
        # a tombstone older than 90 days is dropped, and dropping it counts as a change
        old = {"fav:B": {"v": None, "at": NOW - 91 * DAY}}
        new, changed, _ = S.merge_entries(old, {}, NOW)
        self.assertEqual(new, {})
        self.assertTrue(changed)
        # a stale tombstone arriving fresh is not stored and is not a change
        new, changed, _ = S.merge_entries({}, old, NOW)
        self.assertEqual(new, {})
        self.assertFalse(changed)
        # at 89 days it is still kept
        keep = {"fav:B": {"v": None, "at": NOW - 89 * DAY}}
        self.assertEqual(S.merge_entries(keep, {}, NOW)[0], keep)

    def test_future_at_is_clamped_to_now_plus_60s(self):
        far = {"fav:A": {"v": "x", "at": NOW + 400 * DAY}, "fav:B": {"v": "y", "at": NOW + 30_000}}
        new, changed, clamped = S.merge_entries({}, far, NOW)
        self.assertEqual(clamped, 1)
        self.assertEqual(new["fav:A"]["at"], NOW + 60_000)
        self.assertEqual(new["fav:B"]["at"], NOW + 30_000)
        self.assertTrue(changed)
        # a later honest write beats the clamped one once the real clock passes it
        later, _, _ = S.merge_entries(new, {"fav:A": {"v": "z", "at": NOW + 61_000}}, NOW + 61_000)
        self.assertEqual(later["fav:A"]["v"], "z")

    def test_does_not_mutate_inputs(self):
        cur = {"fav:A": {"v": 1, "at": NOW}}
        inc = {"fav:A": {"v": 2, "at": NOW + 1}}
        S.merge_entries(cur, inc, NOW)
        self.assertEqual(cur["fav:A"]["v"], 1)
        self.assertEqual(inc["fav:A"]["at"], NOW + 1)


class Validation(TempRoot):
    def bad(self, entries):
        with self.assertRaises(S.ValidationError):
            S.validate_merge_body({"entries": entries})

    def test_good_entries_pass(self):
        S.validate_merge_body({"entries": {
            "fav:Movies/Up": {"v": True, "at": 1},
            "played:TV Shows/Bluey/Season 1/Bluey - S01E04 - Daddy Robot.mp4": {"v": 12.5, "at": 2},
            "recent:Movies/Up": {"v": {"t": 1_700_000_000}, "at": 3},
            "pref:sort:tv": {"v": "az", "at": 4},
            "pref:ui": {"v": {"a": 1, "b": "x", "c": None, "d": False}, "at": 5},
            "fav:gone": {"v": None, "at": 6},
        }})
        S.validate_merge_body({"entries": {}})

    def test_bad_keys(self):
        for k in ["Fav:A", "fav", "fav:", ":x", "fav:café", "fav:a\nb", "fav:" + "x" * 201, "1:x", "fav:\t"]:
            self.bad({k: {"v": 1, "at": 1}})

    def test_bad_entries(self):
        for e in [None, 5, [], {"v": 1}, {"at": 1}, {"v": 1, "at": 1, "x": 2}, {"v": 1, "at": -1},
                  {"v": 1, "at": 1.5}, {"v": 1, "at": True}, {"v": 1, "at": "1"}, {"v": 1, "at": 2 ** 60}]:
            self.bad({"fav:A": e})

    def test_bad_values(self):
        for v in [[], [1], "x" * 201, {"a": {"b": 1}}, {"a": [1]}, {str(i): i for i in range(9)},
                  {"bad key": 1}, {"": 1}, float("inf"), 2 ** 60, "\ud800"]:
            self.bad({"fav:A": {"v": v, "at": 1}})

    def test_bad_profile_ids_colors_names_emojis(self):
        for pid in ["", "A", "a b", "a/b", "x" * 25, "a_b", "é", "../x", "a.b"]:
            with self.assertRaises(S.ValidationError):
                S.validate_profile_id(pid)
        for pid in ["a", "mia", "mia-2", "x" * 24, "007"]:
            S.validate_profile_id(pid)
        for color in ["ffd23f", "#fff", "#ffd23g", "#ffd23f0", "red", "", None, 5, "#FFD23F\n"]:
            with self.assertRaises(S.ValidationError):
                S.validate_profile_body(dict(GOOD, color=color))
        for name in ["", "x" * 25, " ", "a<b", "a\nb", None, 3]:
            with self.assertRaises(S.ValidationError):
                S.validate_profile_body(dict(GOOD, name=name))
        for emoji in ["", "ab", "A", "\U0001F98A\U0001F98A", "\U0001F468‍\U0001F469‍\U0001F467", " ", "‍", None, 1]:
            with self.assertRaises(S.ValidationError):
                S.validate_profile_body(dict(GOOD, emoji=emoji))
        for emoji in ["\U0001F98A", "❤️", "\U0001F44B\U0001F3FD", "\U0001F1EC\U0001F1E7", "⭐"]:
            S.validate_profile_body(dict(GOOD, emoji=emoji))
        for body in [{}, {"name": "A"}, dict(GOOD, extra=1), [], None]:
            with self.assertRaises(S.ValidationError):
                S.validate_profile_body(body)
        self.assertEqual(S.validate_profile_body(dict(GOOD, color="#FFD23F"))["color"], "#ffd23f")


class Persistence(TempRoot):
    def seed(self, st):
        st.put_profile("mia", GOOD)
        st.merge("mia", {"entries": {"fav:A": {"v": True, "at": NOW}}})   # rev 1
        st.merge("mia", {"entries": {"fav:B": {"v": True, "at": NOW}}})   # rev 2

    def test_round_trip_survives_restart(self):
        st = self.store()
        self.seed(st)
        again = self.store()
        self.assertEqual(again.get_state("mia")["rev"], 2)
        self.assertEqual(sorted(again.get_state("mia")["entries"]), ["fav:A", "fav:B"])
        self.assertEqual(again.list_profiles()["profiles"][0]["name"], "Mia")

    def test_rev_bumps_only_on_change(self):
        st = self.store()
        self.seed(st)
        r = st.merge("mia", {"entries": {"fav:A": {"v": True, "at": NOW}}})
        self.assertEqual(r["rev"], 2)
        r = st.merge("mia", {"entries": {}})
        self.assertEqual(r["rev"], 2)
        r = st.merge("mia", {"entries": {"fav:A": {"v": False, "at": NOW + 1}}})
        self.assertEqual(r["rev"], 3)

    def test_truncated_file_is_moved_aside_and_previous_copy_restored(self):
        st = self.store()
        self.seed(st)
        path = os.path.join(self.root, "profiles", "mia.json")
        with open(path, "r+b") as f:  # simulated crash: a half-written file
            f.truncate(20)
        again = self.store()
        self.assertEqual(again.get_state("mia")["rev"], 1)  # the copy from before the last write
        self.assertEqual(list(again.get_state("mia")["entries"]), ["fav:A"])
        self.assertTrue([n for n in os.listdir(os.path.join(self.root, "profiles")) if ".corrupt-" in n])
        # and the service keeps working afterwards
        r = again.merge("mia", {"entries": {"fav:C": {"v": 1, "at": NOW}}})
        self.assertEqual(r["rev"], 2)
        self.assertEqual(self.store().get_state("mia")["rev"], 2)

    def test_daily_snapshot_restores_when_prev_is_also_gone(self):
        st = self.store()
        self.seed(st)
        self.clock.ms += DAY  # next UTC day: the first write snapshots the state as it stands
        st.merge("mia", {"entries": {"fav:Z": {"v": 1, "at": self.clock.ms}}})
        days = sorted(os.listdir(os.path.join(self.root, "snapshots")))
        self.assertEqual(len(days), 2)
        path = os.path.join(self.root, "profiles", "mia.json")
        os.unlink(path + ".prev")
        with open(path, "wb") as f:
            f.write(b'{"version":1,"rev":')
        again = self.store()
        self.assertEqual(sorted(again.get_state("mia")["entries"]), ["fav:A", "fav:B"])  # day-2 snapshot
        self.assertEqual(again.get_state("mia")["rev"], 2)

    def test_corrupt_profiles_json_and_total_loss_never_crash(self):
        st = self.store()
        self.seed(st)
        ppath = os.path.join(self.root, "profiles.json")
        with open(ppath, "wb") as f:
            f.write(b"\x00\x00garbage")
        again = self.store()  # restores profiles.json from .prev (profiles.json had one write)
        self.assertIsInstance(again.list_profiles()["profiles"], list)
        for n in os.listdir(self.root):
            if n.startswith("profiles.json"):
                os.unlink(os.path.join(self.root, n))
        shutil.rmtree(os.path.join(self.root, "snapshots"))
        os.mkdir(os.path.join(self.root, "snapshots"))
        empty = self.store()  # nothing left to restore: an empty store, not a crash loop
        self.assertEqual(empty.list_profiles(), {"profiles": []})

    def test_leftover_tmp_files_are_removed_and_ignored(self):
        st = self.store()
        self.seed(st)
        junk = os.path.join(self.root, "profiles", ".mia.json.tmp-1-1")
        with open(junk, "wb") as f:
            f.write(b"half")
        again = self.store()
        self.assertFalse(os.path.exists(junk))
        self.assertEqual(again.get_state("mia")["rev"], 2)

    def test_failed_write_changes_nothing(self):
        st = self.store()
        self.seed(st)
        with mock.patch.object(S, "atomic_write", side_effect=OSError(28, "No space left on device")):
            with self.assertRaises(OSError):
                st.merge("mia", {"entries": {"fav:Q": {"v": 1, "at": NOW}}})
        self.assertEqual(st.get_state("mia")["rev"], 2)
        self.assertNotIn("fav:Q", st.get_state("mia")["entries"])
        self.assertEqual(self.store().get_state("mia")["rev"], 2)

    def test_a_stale_wall_clock_after_a_power_cut_does_not_make_new_writes_lose(self):
        st = self.store()
        st.put_profile("mia", GOOD)
        st.merge("mia", {"entries": {"fav:A": {"v": "before", "at": NOW + 30_000}}})
        # power cut, and the Pi boots with its clock a week behind (no NTP on the hotspot)
        self.clock.ms = NOW - 7 * DAY
        again = self.store()
        r = again.merge("mia", {"entries": {"fav:A": {"v": "after", "at": NOW + 40_000}}})
        # judged against the floor (NOW), not against the week-old wall clock: not clamped, and it wins
        self.assertEqual(r["clamped"], 0)
        self.assertEqual(r["entries"]["fav:A"], {"v": "after", "at": NOW + 40_000})
        # a wrong-clock client still cannot jump far ahead while the clock is behind
        r = again.merge("mia", {"entries": {"fav:B": {"v": 1, "at": NOW + 300 * DAY}}})
        self.assertEqual(r["clamped"], 1)
        self.assertLess(r["entries"]["fav:B"]["at"], NOW + 5 * 60_000)
        # once NTP puts the wall clock right, it is used again
        self.clock.ms = NOW + 3 * DAY
        r = again.merge("mia", {"entries": {"fav:C": {"v": 1, "at": NOW + 3 * DAY + 1000}}})
        self.assertEqual((r["clamped"], r["entries"]["fav:C"]["at"]), (0, NOW + 3 * DAY + 1000))

    def test_snapshots_taken_once_a_day_and_pruned_to_14(self):
        st = self.store()
        st.put_profile("mia", GOOD)
        for i in range(20):
            self.clock.ms = NOW + i * DAY
            st.merge("mia", {"entries": {"fav:K%d" % i: {"v": 1, "at": self.clock.ms}}})
            st.merge("mia", {"entries": {"fav:L%d" % i: {"v": 1, "at": self.clock.ms}}})
        days = sorted(os.listdir(os.path.join(self.root, "snapshots")))
        self.assertEqual(len(days), 14)
        self.assertEqual(days[-1], "2027-02-03")  # NOW is 2027-01-15, plus 19 days
        snap = os.path.join(self.root, "snapshots", days[-1], "profiles", "mia.json")
        self.assertTrue(os.path.isfile(snap))
        # the snapshot is the state BEFORE that day's first write: 18 days x 2 keys
        with open(snap) as f:
            self.assertEqual(len(json.load(f)["entries"]), 38)


class Caps(TempRoot):
    def test_profile_cap_is_50(self):
        st = self.store()
        for i in range(50):
            st.put_profile("p%d" % i, GOOD)
        with self.assertRaises(S.ApiError) as cm:
            st.put_profile("one-too-many", GOOD)
        self.assertEqual(cm.exception.status, 409)
        st.put_profile("p3", dict(GOOD, name="Renamed"))  # updating an existing one still works
        self.assertEqual(st.health()["profiles"], 50)

    def test_entry_cap_is_5000_and_a_refused_merge_changes_nothing(self):
        st = self.store()
        st.put_profile("mia", GOOD)
        st.merge("mia", {"entries": {"fav:%04d" % i: {"v": 1, "at": NOW} for i in range(5000)}})
        self.assertEqual(len(st.get_state("mia")["entries"]), 5000)
        rev = st.get_state("mia")["rev"]
        with self.assertRaises(S.ApiError) as cm:
            st.merge("mia", {"entries": {"fav:extra": {"v": 1, "at": NOW}, "fav:0001": {"v": 2, "at": NOW + 1}}})
        self.assertEqual(cm.exception.status, 409)
        self.assertEqual(st.get_state("mia")["rev"], rev)
        self.assertNotIn("fav:extra", st.get_state("mia")["entries"])
        self.assertEqual(st.get_state("mia")["entries"]["fav:0001"]["v"], 1)
        # an update of an existing key at the cap is fine
        st.merge("mia", {"entries": {"fav:0001": {"v": 2, "at": NOW + 1}}})
        self.assertEqual(st.get_state("mia")["entries"]["fav:0001"]["v"], 2)

    def test_unknown_profile_is_404(self):
        st = self.store()
        for call in (lambda: st.get_state("nobody"), lambda: st.merge("nobody", {"entries": {}})):
            with self.assertRaises(S.ApiError) as cm:
                call()
            self.assertEqual(cm.exception.status, 404)


class Concurrency(TempRoot):
    def test_8_threads_never_lose_an_entry(self):
        st = self.store()
        st.put_profile("mia", GOOD)
        errors = []

        def work(t):
            try:
                for i in range(25):
                    st.merge("mia", {"entries": {"fav:t%d-%d" % (t, i): {"v": i, "at": NOW + i}}})
            except Exception as e:  # pragma: no cover
                errors.append(e)

        threads = [threading.Thread(target=work, args=(t,)) for t in range(8)]
        for th in threads:
            th.start()
        for th in threads:
            th.join()
        self.assertEqual(errors, [])
        state = st.get_state("mia")
        self.assertEqual(len(state["entries"]), 200)
        self.assertEqual(state["rev"], 200)
        self.assertEqual(self.store().get_state("mia")["rev"], 200)


class Http(TempRoot):
    def setUp(self):
        super().setUp()
        self.logs = []
        self.st = S.Store(self.root, clock_ms=self.clock, log=self.logs.append)
        self.server = S.make_server(self.st, "127.0.0.1", 0)
        self.port = self.server.server_address[1]
        self.thread = threading.Thread(target=self.server.serve_forever, daemon=True)
        self.thread.start()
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

    def test_full_round_trip(self):
        status, body, r = self.call("GET", "/state/v1/health")
        self.assertEqual((status, body), (200, {"ok": True, "version": 1, "profiles": 0}))
        self.assertEqual(r.getheader("Cache-Control"), "no-store")
        self.assertTrue(r.getheader("Content-Type").startswith("application/json"))
        status, body, _ = self.call("PUT", "/state/v1/profiles/mia", GOOD)
        self.assertEqual((status, body["id"], body["name"]), (200, "mia", "Mia"))
        self.call("PUT", "/v1/profiles/leo", dict(GOOD, name="Leo", emoji="\U0001F984", color="#00aaff"))  # nginx-stripped form
        status, body, _ = self.call("GET", "/state/v1/profiles")
        self.assertEqual([p["id"] for p in body["profiles"]], ["mia", "leo"])
        self.assertEqual(body["profiles"][0]["emoji"], "\U0001F98A")
        status, body, _ = self.call("GET", "/state/v1/profiles/mia/state")
        self.assertEqual((status, body), (200, {"rev": 0, "entries": {}}))
        entry = {"entries": {"played:TV Shows/Bluey/Season 1/Bluey - S01E04 - Daddy Robot.mp4": {"v": True, "at": NOW},
                             "recent:Movies/Up": {"v": {"t": 1_700_000_000}, "at": NOW}}}
        status, body, _ = self.call("POST", "/state/v1/profiles/mia/merge", entry)
        self.assertEqual((status, body["rev"], body["clamped"], len(body["entries"])), (200, 1, 0, 2))
        status, body2, _ = self.call("GET", "/state/v1/profiles/mia/state")
        self.assertEqual(body2["entries"], body["entries"])
        status, body, _ = self.call("POST", "/state/v1/profiles/mia/merge", {"entries": {}})
        self.assertEqual((status, body["rev"]), (200, 1))
        status, body, _ = self.call("POST", "/state/v1/profiles/mia/merge",
                                    {"entries": {"fav:A": {"v": True, "at": NOW + 10 * DAY}}})
        self.assertEqual((status, body["clamped"]), (200, 1))
        self.assertEqual(body["entries"]["fav:A"]["at"], NOW + 60_000)
        self.assertEqual(self.call("GET", "/state/v1/profiles/leo/state")[1]["entries"], {})

    def test_client_errors_are_clean_json(self):
        h = {"Content-Type": "application/json"}
        self.call("PUT", "/state/v1/profiles/mia", GOOD)
        cases = [
            ("GET", "/state/v1/nope", None, 404),
            ("GET", "/state/v1/profiles/nobody/state", None, 404),
            ("GET", "/state/v1/profiles/BAD/state", None, 400),
            ("PUT", "/state/v1/profiles/Bad_Id", GOOD, 400),
            ("PUT", "/state/v1/profiles/" + "x" * 25, GOOD, 400),
            ("PUT", "/state/v1/profiles/ok", dict(GOOD, color="red"), 400),
            ("PUT", "/state/v1/profiles/ok", {"name": "x"}, 400),
            ("POST", "/state/v1/profiles/mia/merge", {"entries": {"BAD": {"v": 1, "at": 1}}}, 400),
            ("POST", "/state/v1/profiles/mia/merge", {"entries": []}, 400),
            ("POST", "/state/v1/profiles/mia/merge", [], 400),
            ("POST", "/state/v1/profiles/nobody/merge", {"entries": {}}, 404),
            ("DELETE", "/state/v1/profiles/mia", None, 405),
            ("PUT", "/state/v1/health", None, 405),
            ("PATCH", "/state/v1/profiles/mia/state", None, 405),
        ]
        for method, path, body, want in cases:
            status, payload, _ = self.call(method, path, body, headers=h if body is not None else {})
            self.assertEqual(status, want, (method, path))
            self.assertEqual(list(payload), ["error"], (method, path))
            self.assertNotIn("Traceback", payload["error"])
        self.assertEqual(self.call("DELETE", "/state/v1/profiles/mia")[2].getheader("Allow"), "PUT")
        self.assertEqual(self.call("GET", "/state/v1/health")[1]["profiles"], 1)  # nothing was created or removed

    def test_oversized_and_malformed_bodies(self):
        big = json.dumps({"entries": {"fav:k%d" % i: {"v": "x" * 100, "at": 1} for i in range(1000)}}).encode()
        self.assertGreater(len(big), 64 * 1024)
        self.call("PUT", "/state/v1/profiles/mia", GOOD)
        status, payload, _ = self.call("POST", "/state/v1/profiles/mia/merge", raw=big)
        self.assertEqual((status, "too large" in payload["error"]), (413, True))
        for raw in [b"{not json", b"", b'{"entries":{}} trailing', b'{"entries":NaN}', b'{"entries":{"fav:a":{"v":1e999,"at":1}}}',
                    b'{"entries":{},"entries":{}}', b"\xff\xfe", b"[" * 50000]:
            status, payload, _ = self.call("POST", "/state/v1/profiles/mia/merge", raw=raw)
            self.assertEqual(status, 400, raw[:30])
            self.assertEqual(list(payload), ["error"])
        c = http.client.HTTPConnection("127.0.0.1", self.port, timeout=5)  # no Content-Length at all
        c.putrequest("POST", "/state/v1/profiles/mia/merge")
        c.endheaders()
        r = c.getresponse()
        self.assertEqual(r.status, 411)
        c.close()
        self.assertEqual(self.call("GET", "/state/v1/profiles/mia/state")[1]["rev"], 0)

    def test_cross_origin_writes_are_refused(self):
        host = "127.0.0.1:%d" % self.port
        status, _, _ = self.call("PUT", "/state/v1/profiles/mia", GOOD, headers={"Origin": "http://evil.example"})
        self.assertEqual(status, 403)
        status, _, _ = self.call("PUT", "/state/v1/profiles/mia", GOOD, headers={"Origin": "http://" + host})
        self.assertEqual(status, 200)
        status, _, _ = self.call("PUT", "/state/v1/profiles/mia", GOOD, headers={"Origin": "null"})
        self.assertEqual(status, 403)

    def test_server_error_never_leaks_a_stack_trace(self):
        self.call("PUT", "/state/v1/profiles/mia", GOOD)
        with mock.patch.object(S, "atomic_write", side_effect=OSError(5, "I/O error")):
            status, payload, _ = self.call("POST", "/state/v1/profiles/mia/merge",
                                           {"entries": {"fav:A": {"v": 1, "at": NOW}}})
        self.assertEqual((status, payload), (500, {"error": "storage error"}))
        with mock.patch.object(S.Store, "health", side_effect=RuntimeError("boom secret")):
            status, payload, _ = self.call("GET", "/state/v1/health")
        self.assertEqual((status, payload), (500, {"error": "internal error"}))
        self.assertEqual(self.call("GET", "/state/v1/profiles/mia/state")[1]["rev"], 0)

    def test_one_log_line_per_request_without_the_query(self):
        self.logs.clear()
        self.call("GET", "/state/v1/health?token=secret123")
        lines = [ln for ln in self.logs if ln.startswith("GET")]
        self.assertEqual(lines, ["GET /state/v1/health 200"])
        self.assertFalse(any("secret123" in ln for ln in self.logs))

    def test_concurrent_http_merges_lose_nothing(self):
        self.call("PUT", "/state/v1/profiles/mia", GOOD)
        results = []

        def work(t):
            for i in range(10):
                results.append(self.call("POST", "/state/v1/profiles/mia/merge",
                                         {"entries": {"fav:h%d-%d" % (t, i): {"v": 1, "at": NOW}}})[0])

        threads = [threading.Thread(target=work, args=(t,)) for t in range(8)]
        for th in threads:
            th.start()
        for th in threads:
            th.join()
        self.assertEqual(results, [200] * 80)
        self.assertEqual(len(self.call("GET", "/state/v1/profiles/mia/state")[1]["entries"]), 80)


if __name__ == "__main__":
    unittest.main(verbosity=1)
