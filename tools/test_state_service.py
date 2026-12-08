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
    def test_profile_cap_is_200_and_shared_profiles_are_never_archived(self):
        self.assertEqual(S.MAX_PROFILES, 200)
        st = self.store()
        with mock.patch.object(S, "MAX_PROFILES", 12):
            for i in range(12):
                st.put_profile("p%d" % i, GOOD)
            with self.assertRaises(S.ApiError) as cm:
                st.put_profile("one-too-many", GOOD)
            self.assertEqual(cm.exception.status, 409)
            st.put_profile("p3", dict(GOOD, name="Renamed"))  # updating an existing one still works
            self.assertEqual(st.health()["profiles"], 12)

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


# ---------------------------------------------------------------- who is calling --

ARP_HEAD = "IP address       HW type     Flags       HW address            Mask     Device\n"
ROUTE_HEAD = "Iface\tDestination\tGateway \tFlags\tRefCnt\tUse\tMetric\tMask\t\tMTU\tWindow\tIRTT\n"
GW = "192.168.68.1"
GW_MAC = "aa:aa:aa:00:00:01"
M1, M2, M3 = "02:00:00:00:00:01", "02:00:00:00:00:02", "02:00:00:00:00:03"


def arp(*rows):
    """rows are (ip, mac) or (ip, mac, flags); the gateway row is always there."""
    out = ARP_HEAD
    for row in (((GW, GW_MAC),) + rows):
        ip, mac, flags = (row + ("0x2",))[:3]
        out += "%-16s 0x1         %-11s %-21s *        wlan0\n" % (ip, flags, mac)
    return out


def route(gw=GW):
    packed = int.from_bytes(bytes(int(x) for x in gw.split("."))[::-1], "big")
    return ROUTE_HEAD + "wlan0\t00000000\t%08X\t0003\t0\t0\t600\t00000000\t0\t0\t0\n" % packed


class Net:
    """Stands in for /proc/net/arp and /proc/net/route."""

    def __init__(self, *rows):
        self.set(*rows)

    def set(self, *rows):
        self.arp, self.route = arp(*rows), route()

    def __call__(self):
        return self.arp, self.route


IP1, IP2, IP3 = "192.168.68.61", "192.168.68.62", "192.168.68.63"
FP_IPAD = "iPad|iPadOS 18|820x1180|2x|en-GB|Europe/London"
FP_IPHONE = "iPhone|iOS 18|390x844|3x|en-GB|Europe/London"


def fp_id(fp):
    import hashlib
    return "d-" + hashlib.sha256(fp.encode("ascii")).hexdigest()[:10]


class MacLookup(unittest.TestCase):
    def mac(self, ip, *rows, **kw):
        return S.mac_for_ip(ip, arp(*rows), kw.get("route", route()))

    def test_a_directly_attached_client_has_its_mac(self):
        self.assertEqual(self.mac(IP1, (IP1, M1)), M1)
        self.assertEqual(self.mac(IP1, (IP1, "02:AB:CD:00:00:0A")), "02:ab:cd:00:00:0a")  # lowercase

    def test_no_row_means_no_mac_a_routed_client(self):
        self.assertIsNone(self.mac("10.9.9.9", (IP1, M1)))
        self.assertIsNone(self.mac(None, (IP1, M1)))

    def test_incomplete_and_zero_and_broadcast_and_multicast_are_ignored(self):
        self.assertIsNone(self.mac(IP1, (IP1, M1, "0x0")))
        self.assertIsNone(self.mac(IP1, (IP1, "00:00:00:00:00:00")))
        self.assertIsNone(self.mac(IP1, (IP1, "ff:ff:ff:ff:ff:ff")))
        self.assertIsNone(self.mac(IP1, (IP1, "01:00:5e:00:00:01")))
        self.assertEqual(self.mac(IP1, (IP1, M1, "0x6")), M1)  # a permanent complete entry is complete

    def test_the_gateways_mac_is_ignored(self):
        self.assertIsNone(self.mac(IP1, (IP1, GW_MAC)))      # proxy-ARP: a client answering with the router's MAC
        self.assertIsNone(self.mac(GW))                       # and the gateway itself

    def test_a_mac_seen_for_more_than_3_addresses_is_ignored(self):
        three = [("192.168.68.7%d" % i, M1) for i in range(3)]
        self.assertEqual(self.mac("192.168.68.70", *three), M1)
        four = three + [("192.168.68.73", M1)]
        self.assertIsNone(self.mac("192.168.68.70", *four))

    def test_x_real_ip_is_trusted_only_from_nginx_on_loopback(self):
        self.assertEqual(S.trusted_client_ip("127.0.0.1", IP1), IP1)
        self.assertEqual(S.trusted_client_ip("127.0.0.1", " %s " % IP1), IP1)
        self.assertIsNone(S.trusted_client_ip("192.168.68.99", IP1))
        self.assertIsNone(S.trusted_client_ip("10.42.0.7", IP1))
        self.assertIsNone(S.trusted_client_ip("127.0.0.1", "not-an-ip"))
        self.assertIsNone(S.trusted_client_ip("127.0.0.1", "2001:db8::1"))
        self.assertIsNone(S.trusted_client_ip("127.0.0.1", None))


class Whoami(TempRoot):
    def setUp(self):
        super().setUp()
        self.net = Net((IP1, M1), (IP2, M2))

    def store(self):
        return S.Store(self.root, clock_ms=self.clock, log=quiet, net_tables=self.net)

    def record(self, st, pid):
        return next(p for p in st._profiles if p["id"] == pid)

    def test_new_device_is_created_with_an_id_derived_from_its_fingerprint(self):
        st = self.store()
        r = st.whoami(FP_IPAD, IP1)
        self.assertEqual((r["created"], r["via"]), (True, "new"))
        self.assertEqual(r["profile"]["id"], fp_id(FP_IPAD))
        self.assertEqual(sorted(r["profile"]), ["color", "emoji", "id", "name"])
        self.assertEqual(r["profile"]["name"], "iPad")
        rec = self.record(st, r["profile"]["id"])
        self.assertEqual((rec["kind"], rec["macs"], rec["fps"]), ("device", {M1: NOW // 1000}, [FP_IPAD]))
        # a lost state dir or a re-created Pi derives the same id
        other = tempfile.mkdtemp(prefix="kidsstate-test-")
        self.addCleanup(shutil.rmtree, other, True)
        again = S.Store(other, clock_ms=self.clock, log=quiet, net_tables=self.net)
        self.assertEqual(again.whoami(FP_IPAD, IP1)["profile"], r["profile"])  # same id, name, emoji, colour

    def test_look_is_deterministic_and_comes_from_the_fixed_lists(self):
        import hashlib
        st = self.store()
        p = st.whoami(FP_IPAD, IP1)["profile"]
        look = hashlib.sha256(p["id"].encode()).digest()
        self.assertEqual(p["emoji"], S.DEVICE_EMOJI[look[0] % 12])
        self.assertEqual(p["color"], S.DEVICE_COLORS[look[1] % 8])
        self.assertEqual((len(S.DEVICE_EMOJI), len(S.DEVICE_COLORS)), (12, 8))
        for e in S.DEVICE_EMOJI:
            self.assertTrue(S.valid_emoji(e), e)
        for c in S.DEVICE_COLORS:
            self.assertRegex(c, r"^#[0-9a-f]{6}$")
        self.assertEqual(len(set(S.DEVICE_EMOJI)), 12)

    def test_mac_hit_returns_the_profile_and_learns_a_new_fingerprint(self):
        st = self.store()
        first = st.whoami(FP_IPAD, IP1)["profile"]
        r = st.whoami("iPad|iPadOS 19|820x1180|2x|en-GB|Europe/London", IP1)
        self.assertEqual((r["profile"], r["created"], r["via"]), (first, False, "mac"))
        self.assertEqual(len(self.record(st, first["id"])["fps"]), 2)
        self.assertEqual(st.health()["profiles"], 1)

    def test_mac_miss_then_fp_hit_learns_the_new_mac(self):
        st = self.store()
        first = st.whoami(FP_IPAD, IP1)["profile"]
        # the same iPad on the hotspot: iOS Private Wi-Fi Address gives it another MAC
        self.net.set((IP2, M2))
        r = st.whoami(FP_IPAD, IP2)
        self.assertEqual((r["profile"], r["created"], r["via"]), (first, False, "fp"))
        self.assertEqual(sorted(self.record(st, first["id"])["macs"]), [M1, M2])
        r = st.whoami("iPad|something else entirely", IP2)  # and now the MAC alone finds it
        self.assertEqual((r["profile"], r["via"]), (first, "mac"))

    def test_mac_hit_beats_a_fingerprint_that_belongs_to_another_profile(self):
        st = self.store()
        a = st.whoami(FP_IPAD, IP1)["profile"]
        b = st.whoami(FP_IPHONE, IP2)["profile"]
        self.assertNotEqual(a["id"], b["id"])
        r = st.whoami(FP_IPHONE, IP1)   # device A's MAC, device B's fingerprint
        self.assertEqual((r["profile"], r["via"]), (a, "mac"))
        self.assertIn(FP_IPHONE, self.record(st, a["id"])["fps"])
        self.assertNotIn(FP_IPHONE, self.record(st, b["id"])["fps"][1:])

    def test_untrusted_macs_fall_back_to_the_fingerprint_only(self):
        cases = {
            "gateway mac": Net((IP1, GW_MAC)),
            "four addresses": Net((IP1, M1), ("192.168.68.71", M1), ("192.168.68.72", M1), ("192.168.68.73", M1)),
            "incomplete": Net((IP1, M1, "0x0")),
            "zero": Net((IP1, "00:00:00:00:00:00")),
            "no row": Net((IP2, M2)),
        }
        for name, net in cases.items():
            root = tempfile.mkdtemp(prefix="kidsstate-test-")
            self.addCleanup(shutil.rmtree, root, True)
            st = S.Store(root, clock_ms=self.clock, log=quiet, net_tables=net)
            r = st.whoami(FP_IPAD, IP1)
            self.assertEqual((r["via"], self.record(st, r["profile"]["id"]).get("macs", {})), ("new", {}), name)
            r = st.whoami(FP_IPAD, IP1)
            self.assertEqual((r["via"], r["created"]), ("fp", False), name)

    def test_no_client_ip_means_fingerprint_only(self):
        st = self.store()
        a = st.whoami(FP_IPAD)["profile"]
        self.assertEqual(st.whoami(FP_IPAD)["profile"], a)
        self.assertEqual(st.health()["profiles"], 1)

    def test_twins_with_the_same_fingerprint_get_separate_profiles_by_mac(self):
        st = self.store()
        a = st.whoami(FP_IPAD, IP1)
        b = st.whoami(FP_IPAD, IP2)     # same fingerprint, MAC 2, and device 1 is visible on the network
        self.assertEqual((a["via"], b["via"], b["created"]), ("new", "new", True))
        self.assertNotEqual(a["profile"]["id"], b["profile"]["id"])
        self.assertEqual((a["profile"]["name"], b["profile"]["name"]), ("iPad", "iPad 2"))
        self.assertEqual(st.whoami(FP_IPAD, IP1)["profile"], a["profile"])
        self.assertEqual(st.whoami(FP_IPAD, IP2)["profile"], b["profile"])
        self.assertEqual(self.store().whoami(FP_IPAD, IP2)["profile"], b["profile"])  # and after a restart

    def test_a_twin_first_seen_on_a_new_network_attaches_to_the_first_twin(self):
        st = self.store()
        a = st.whoami(FP_IPAD, IP1)["profile"]
        self.net.set((IP3, M3))        # a new network: neither M1 nor M2 is visible, M3 is new
        r = st.whoami(FP_IPAD, IP3)
        self.assertEqual((r["profile"], r["via"]), (a, "fp"))   # documented limit; adopt or rename fixes it

    def test_names_come_from_the_leading_token_and_stay_unique(self):
        st = self.store()
        self.net.set()
        names = []
        for fp in ["iPad|a", "iPad|b", "iPad|c", "iPhone|x", "Mac|x", "Android|x", "Windows|x", "Zorp|x", "ipad|lower", "|nothing"]:
            names.append(st.whoami(fp)["profile"]["name"])
        self.assertEqual(names, ["iPad", "iPad 2", "iPad 3", "iPhone", "Mac", "Android", "Windows", "Device",
                                 "iPad 4", "Device 2"])

    def test_mac_and_fingerprint_caps_drop_the_oldest(self):
        st = self.store()
        first = st.whoami(FP_IPAD, IP1)["profile"]
        macs = ["02:00:00:00:01:%02x" % i for i in range(8)]
        for i, m in enumerate(macs):
            self.clock.ms += 10_000
            self.net.set((IP2, m))
            self.assertEqual(st.whoami(FP_IPAD, IP2)["profile"], first)
        rec = self.record(st, first["id"])
        self.assertEqual(len(rec["macs"]), 6)
        self.assertEqual(sorted(rec["macs"]), sorted(macs[2:]))   # M1 and the two oldest went
        for i in range(8):
            self.assertEqual(st.whoami("iPad|variant %d" % i, IP2)["profile"], first)
        rec = self.record(st, first["id"])
        self.assertEqual(rec["fps"], ["iPad|variant %d" % i for i in range(2, 8)])

    def test_a_profile_whose_fingerprint_fell_out_of_the_list_still_matches_by_fp_hash(self):
        st = self.store()
        first = st.whoami(FP_IPAD, IP1)["profile"]
        for i in range(8):
            st.whoami("iPad|variant %d" % i, IP1)
        self.net.set((IP3, M3))
        self.assertEqual(st.whoami(FP_IPAD, IP3)["profile"], first)

    def test_records_survive_a_restart_and_a_legacy_profile_is_shared(self):
        legacy = {"version": 1, "profiles": [{"id": "family", "name": "Family", "emoji": "\U0001F3E0", "color": "#ffd23f"}]}
        with open(os.path.join(self.root, "profiles.json"), "w") as f:
            json.dump(legacy, f)
        st = self.store()
        a = st.whoami(FP_IPAD, IP1)["profile"]
        again = self.store()
        self.assertEqual([p["id"] for p in again.list_profiles()["profiles"]], ["family", a["id"]])
        self.assertEqual(again.whoami(FP_IPAD, IP1)["via"], "mac")
        self.assertNotIn("kind", self.record(again, "family"))
        with mock.patch.object(S, "MAX_PROFILES", 2):   # the legacy profile counts as shared: never archived
            again.whoami("Mac|new", None)
            self.assertEqual(sorted(p["id"] for p in again._profiles).count("family"), 1)

    def test_8_threads_with_one_mac_and_fingerprint_create_one_profile(self):
        st = self.store()
        results = []

        def work():
            results.append(st.whoami(FP_IPAD, IP1))

        threads = [threading.Thread(target=work) for _ in range(8)]
        for th in threads:
            th.start()
        for th in threads:
            th.join()
        self.assertEqual(st.health()["profiles"], 1)
        self.assertEqual(len({r["profile"]["id"] for r in results}), 1)
        self.assertEqual(sorted(r["created"] for r in results), [False] * 7 + [True])

    def test_at_the_cap_the_oldest_device_is_archived_not_deleted(self):
        st = self.store()
        self.net.set()
        with mock.patch.object(S, "MAX_PROFILES", 5):
            ids = []
            for i in range(5):
                self.clock.ms += 3600_000
                ids.append(st.whoami("Mac|device %d" % i)["profile"]["id"])
            st.merge(ids[0], {"entries": {"fav:Movies/Up": {"v": True, "at": self.clock.ms}}})
            self.clock.ms += 3600_000
            st.merge(ids[1], {"entries": {"fav:Movies/Cars": {"v": True, "at": self.clock.ms}}})  # ids[1] is now newer
            self.clock.ms += 3600_000
            r = st.whoami("Mac|device 5")
            self.assertTrue(r["created"])
            live = [p["id"] for p in st.list_profiles()["profiles"]]
            self.assertEqual(len(live), 5)
            oldest = ids[2]    # ids[0] and ids[1] were active after it
            self.assertNotIn(oldest, live)
            self.assertIn(ids[0], live)
            adir = os.path.join(self.root, "archived")
            self.assertTrue(os.path.isfile(os.path.join(adir, oldest + ".profile.json")))
            self.clock.ms += 3600_000
            st.whoami("Mac|device 6")        # archives ids[3]
            # an archived profile's files are moved, not lost
            self.assertTrue(any(n.startswith(ids[3]) for n in os.listdir(adir)))
            self.assertEqual(self.store().health()["profiles"], 5)

    def test_archived_state_file_is_moved_with_its_entries(self):
        st = self.store()
        self.net.set()
        with mock.patch.object(S, "MAX_PROFILES", 2):
            a = st.whoami("Mac|a")["profile"]["id"]
            st.merge(a, {"entries": {"fav:Movies/Up": {"v": True, "at": self.clock.ms}}})
            self.clock.ms += 1000
            st.whoami("Mac|b")
            self.clock.ms += 1000
            st.whoami("Mac|c")     # a is the oldest by activity? b and c are newer than a's write
        adir = os.path.join(self.root, "archived")
        moved = os.path.join(adir, a + ".json")
        self.assertTrue(os.path.isfile(moved))
        with open(moved) as f:
            self.assertIn("fav:Movies/Up", json.load(f)["entries"])
        self.assertFalse(os.path.exists(os.path.join(self.root, "profiles", a + ".json")))

    def test_idle_400_days_archives_but_the_returning_device_keeps_its_data(self):
        st = self.store()
        self.net.set()
        a = st.whoami("Mac|a")["profile"]["id"]
        b = st.whoami("Mac|b")["profile"]["id"]
        st.merge(a, {"entries": {"fav:Movies/Up": {"v": True, "at": self.clock.ms}}})
        self.clock.ms += 399 * DAY
        st.whoami("Mac|c")
        self.assertEqual(st.health()["profiles"], 3)          # 399 days: nobody archived
        self.clock.ms += 2 * DAY                                # 401 days
        r = st.whoami("Mac|a")                                  # a returns: kept, data intact
        self.assertEqual((r["profile"]["id"], r["created"]), (a, False))
        self.assertIn("fav:Movies/Up", st.get_state(a)["entries"])
        live = [p["id"] for p in st.list_profiles()["profiles"]]
        self.assertNotIn(b, live)                               # b idle 401 days: archived
        self.assertTrue(os.path.isfile(os.path.join(self.root, "archived", b + ".profile.json")))
        self.assertEqual(self.store().health()["profiles"], 2)

    def adopt_setup(self):
        st = self.store()
        self.net.set()
        a = st.whoami("Mac|a")["profile"]["id"]
        b = st.whoami("Mac|b")["profile"]["id"]
        st.merge(a, {"entries": {"fav:A": {"v": 1, "at": NOW}, "fav:both": {"v": "a", "at": NOW}}})
        st.merge(b, {"entries": {"fav:B": {"v": 2, "at": NOW}, "fav:both": {"v": "b", "at": NOW + 10}}})
        return st, a, b

    def test_adopt_merges_aliases_and_archives(self):
        st, a, b = self.adopt_setup()
        r = st.adopt(a, {"from": b})
        self.assertEqual(sorted(r["entries"]), ["fav:A", "fav:B", "fav:both"])
        self.assertEqual(r["entries"]["fav:both"]["v"], "b")      # the normal merge rule: greater at wins
        self.assertEqual([p["id"] for p in st.list_profiles()["profiles"]], [a])
        adir = os.path.join(self.root, "archived")
        self.assertTrue(os.path.isfile(os.path.join(adir, b + ".json")))
        self.assertTrue(os.path.isfile(os.path.join(adir, b + ".profile.json")))
        # b's fingerprint, and b's old id, now resolve to a
        w = st.whoami("Mac|b")
        self.assertEqual((w["profile"]["id"], w["created"], w["via"]), (a, False, "fp"))
        self.assertEqual(st.get_state(b)["entries"], st.get_state(a)["entries"])
        st.merge(b, {"entries": {"fav:C": {"v": 3, "at": NOW}}})   # a stale client still writing to b
        self.assertIn("fav:C", st.get_state(a)["entries"])
        again = self.store()                                         # aliases survive a restart
        self.assertEqual(again.whoami("Mac|b")["profile"]["id"], a)
        with self.assertRaises(S.ApiError) as cm:
            again.put_profile(b, GOOD)
        self.assertEqual(cm.exception.status, 409)

    def test_adopt_chains_and_refusals(self):
        st, a, b = self.adopt_setup()
        c = st.whoami("Mac|c")["profile"]["id"]
        st.adopt(b, {"from": c})
        st.adopt(a, {"from": b})                                     # c -> b -> a collapses to c -> a
        self.assertEqual(st._aliases, {b: a, c: a})
        for body, status in [({"from": a}, 400), ({"from": "nobody"}, 404), ({}, 400), ({"from": a, "x": 1}, 400)]:
            with self.assertRaises((S.ValidationError, S.ApiError)) as cm:
                st.adopt(a, body)
            self.assertEqual(getattr(cm.exception, "status", 400), status)
        with self.assertRaises(S.ApiError) as cm:
            st.adopt("nobody", {"from": a})
        self.assertEqual(cm.exception.status, 404)

    def test_adopt_is_all_or_nothing_when_the_target_would_overflow(self):
        st, a, b = self.adopt_setup()
        st.merge(a, {"entries": {"fav:%04d" % i: {"v": 1, "at": NOW} for i in range(S.MAX_ENTRIES - 2)}})
        with self.assertRaises(S.ApiError) as cm:
            st.adopt(a, {"from": b})
        self.assertEqual(cm.exception.status, 409)
        self.assertEqual(st.health()["profiles"], 2)
        self.assertEqual(st._aliases, {})


class WhoamiHttp(TempRoot):
    def setUp(self):
        super().setUp()
        self.net = Net((IP1, M1))
        self.st = S.Store(self.root, clock_ms=self.clock, log=quiet, net_tables=self.net)
        self.server = S.make_server(self.st, "127.0.0.1", 0)
        self.port = self.server.server_address[1]
        threading.Thread(target=self.server.serve_forever, daemon=True).start()
        self.addCleanup(self.stop)

    def stop(self):
        self.server.shutdown()
        self.server.server_close()

    def call(self, method, path, body=None, headers=None):
        c = http.client.HTTPConnection("127.0.0.1", self.port, timeout=5)
        c.request(method, path, body=None if body is None else json.dumps(body).encode(), headers=headers or {})
        r = c.getresponse()
        payload = json.loads(r.read().decode())
        c.close()
        return r.status, payload, r

    def test_whoami_round_trip_and_headers(self):
        from urllib.parse import quote
        url = "/state/v1/whoami?fp=" + quote(FP_IPAD, safe="")
        status, body, r = self.call("GET", url, headers={"X-Real-IP": IP1})
        self.assertEqual(status, 200)
        self.assertEqual(sorted(body), ["created", "profile", "via"])
        self.assertEqual((body["created"], body["via"], body["profile"]["id"]), (True, "new", fp_id(FP_IPAD)))
        self.assertEqual(r.getheader("Cache-Control"), "no-store")
        self.assertIsNone(r.getheader("Set-Cookie"))
        status, body, _ = self.call("GET", url, headers={"X-Real-IP": IP1})
        self.assertEqual((body["created"], body["via"]), (False, "mac"))
        self.assertEqual(self.call("GET", url.replace("/state", ""))[1]["via"], "fp")   # no X-Real-IP: fp only
        self.assertEqual(self.call("GET", url, headers={"X-Real-IP": "garbage"})[1]["via"], "fp")
        self.assertEqual(self.call("GET", "/state/v1/profiles")[1]["profiles"][0]["id"], fp_id(FP_IPAD))
        self.assertEqual(self.call("GET", "/state/v1/health")[1]["profiles"], 1)

    def test_bad_or_missing_fp_is_a_clean_400(self):
        for q in ["", "?fp=", "?fp=%20%20", "?fp=%C3%A9", "?fp=a%0Ab", "?fp=" + "x" * 201,
                  "?fp=a&fp=b", "?other=1", "?fp=%00"]:
            status, body, _ = self.call("GET", "/state/v1/whoami" + q)
            self.assertEqual((status, list(body)), (400, ["error"]), q)
        self.assertEqual(self.call("GET", "/state/v1/whoami?fp=" + "x" * 200)[0], 200)
        self.assertEqual(self.call("GET", "/state/v1/whoami?fp=a%20b%7Cc")[0], 200)
        self.assertEqual(self.call("POST", "/state/v1/whoami", {})[0], 405)
        self.assertEqual(self.st.health()["profiles"], 2)

    def test_a_page_on_another_site_may_not_ask(self):
        status, _, _ = self.call("GET", "/state/v1/whoami?fp=iPad", headers={"Sec-Fetch-Site": "cross-site"})
        self.assertEqual(status, 403)
        self.assertEqual(self.call("GET", "/state/v1/whoami?fp=iPad", headers={"Sec-Fetch-Site": "same-origin"})[0], 200)
        self.assertEqual(self.st.health()["profiles"], 1)

    def test_adopt_over_http_refuses_cross_origin(self):
        a = self.call("GET", "/state/v1/whoami?fp=Mac%7Ca")[1]["profile"]["id"]
        b = self.call("GET", "/state/v1/whoami?fp=Mac%7Cb")[1]["profile"]["id"]
        self.call("POST", "/state/v1/profiles/%s/merge" % b, {"entries": {"fav:B": {"v": 1, "at": NOW}}})
        status, _, _ = self.call("POST", "/state/v1/profiles/%s/adopt" % a, {"from": b},
                                 headers={"Origin": "http://evil.example"})
        self.assertEqual(status, 403)
        status, body, _ = self.call("POST", "/state/v1/profiles/%s/adopt" % a, {"from": b})
        self.assertEqual((status, list(body["entries"])), (200, ["fav:B"]))
        self.assertEqual(self.call("GET", "/state/v1/profiles/%s/state" % b)[1]["entries"], body["entries"])
        self.assertEqual(self.call("POST", "/state/v1/profiles/%s/adopt" % a, {"from": a})[0], 400)



if __name__ == "__main__":
    unittest.main(verbosity=1)
