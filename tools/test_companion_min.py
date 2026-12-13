#!/usr/bin/env python3
"""Tests for tools/companion_min.py. Run: python3 -I tools/test_companion_min.py

@pocTriage: committed unittest suite for the small Companion client (issue #111). It needs only the standard library; the tests that
use the crypto (pair-verify, sealed frames, every session test) need `cryptography` and skip with a message when it is not installed.
The golden values come from tools/fixtures/companion_min.json, which claudedocs/research/2026-12-12-atv-minimal-client/gen_fixtures.py
wrote from pyatv 0.18.0 (tools/test_companion_min_live.py checks the fixture against pyatv itself). The Apple TV is
tools/fake_apple_tv.py on loopback: no real device and no LAN is touched.
"""
import asyncio
import hashlib
import json
import os
import struct
import sys
import unittest

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)  # -I drops the script dir from sys.path; add it back on purpose
import companion_min as C  # noqa: E402
import fake_apple_tv as F  # noqa: E402

try:
    C.load_crypto()
    HAVE_CRYPTO = True
except ImportError:
    HAVE_CRYPTO = False
    print("note: `cryptography` is not installed here, so the pair-verify, sealed-frame and session tests are skipped "
          "(run this file in a venv that has it)", file=sys.stderr)
needs_crypto = unittest.skipUnless(HAVE_CRYPTO, "cryptography is not installed")

with open(os.path.join(HERE, "fixtures", "companion_min.json"), encoding="utf-8") as fh:
    FX = json.load(fh)
SESSION = FX["session"]
SECRET_PARTS = SESSION["credentials"].split(":")
LINK = SESSION["link"]
ADDRESS = "127.0.0.1"


def untag(t):
    kind = t[0]
    if kind == "null":
        return None
    if kind in ("bool", "str"):
        return t[1]
    if kind == "int":
        return int(t[1])
    if kind == "float":
        return struct.unpack("<d", bytes.fromhex(t[1]))[0]
    if kind == "bytes":
        return bytes.fromhex(t[1])
    if kind == "str-repeat":
        return t[1] * t[2]
    if kind == "bytes-pattern":
        return bytes(i % 256 for i in range(t[1]))
    if kind == "uuid":
        import uuid
        return uuid.UUID(bytes=bytes.fromhex(t[1]))
    if kind == "list":
        return [untag(v) for v in t[1]]
    if kind == "dict":
        return {untag(k): untag(v) for k, v in t[1]}
    raise AssertionError(kind)


def scripted_entropy(n):
    """The bytes pyatv's client used in the recorded session, by the size asked for."""
    return {32: bytes.fromhex(SESSION["verify_seed"]), 2: SESSION["xid_start"].to_bytes(2, "big"),
            4: SESSION["local_sid"].to_bytes(4, "big"), 6: bytes.fromhex(SESSION["rp_id"])}[n]


class PinnedXid(C.CompanionClient):
    """A client whose command XIDs are the ones pyatv's client used, so that the frames can be compared byte for byte."""
    PINNED = {c["name"]: c["x"] for c in reversed(SESSION["commands"])}

    def _opack_frame(self, frame_type, data):
        if data.get("_i") in self.PINNED:
            self._xid = self.PINNED[data["_i"]]
        return super()._opack_frame(frame_type, data)


def run(coro):
    return asyncio.run(coro)


class OpackGolden(unittest.TestCase):
    def test_pack_matches_pyatv(self):
        for case in FX["opack"]["pack"]:
            with self.subTest(case["name"]):
                packed = C.pack(untag(case["value"]))
                if "packed" in case:
                    self.assertEqual(packed.hex(), case["packed"])
                else:    # a long value: length, hash and head
                    self.assertEqual(len(packed), case["packed_len"])
                    self.assertEqual(hashlib.sha256(packed).hexdigest(), case["packed_sha256"])
                    self.assertEqual(packed[:64].hex(), case["packed_head"])

    def test_unpack_of_packed_matches_pyatv(self):
        for case in FX["opack"]["pack"]:
            if "packed" not in case:
                continue
            with self.subTest(case["name"]):
                value, rest = C.unpack(bytes.fromhex(case["packed"]))
                self.assertEqual(value, untag(case["unpacked"]))
                self.assertEqual(rest.hex(), case["rest"])

    def test_unpack_of_raw_bytes_matches_pyatv(self):
        for case in FX["opack"]["unpack"]:
            with self.subTest(case["name"]):
                raw = bytes.fromhex(case["input"])
                if case.get("error"):
                    with self.assertRaises(ValueError):
                        C.unpack(raw)
                    continue
                value, rest = C.unpack(raw)
                self.assertEqual(value, untag(case["value"]))
                self.assertEqual(rest.hex(), case["rest"])

    def test_corpus_covers_every_width_and_the_uid_forms(self):
        names = {c["name"] for c in FX["opack"]["pack"]}
        for needed in ("int-ff", "int-ffff", "int-ffffffff", "int-ffffffffffffffff", "float-1.5", "str-len-65536", "bytes-len-65536",
                       "list-len-15", "dict-len-16", "uid-index-over-32", "uid-index-over-255", "frame-launch", "null", "true"):
            self.assertIn(needed, names)
        values = {c["name"]: untag(c["value"]) for c in FX["opack"]["pack"]}
        self.assertIn(b"\xc1", C.pack(values["uid-index-over-32"]))      # a one-byte index
        self.assertIn(b"\xc2", C.pack(values["uid-index-over-255"]))     # a two-byte index

    def test_values_pack_cannot_express_are_refused(self):
        for bad in (-1, 2 ** 64, object(), {1, 2}, 1 + 2j):
            with self.subTest(bad=type(bad).__name__):
                with self.assertRaises((ValueError, TypeError)):
                    C.pack(bad)


class TlvGolden(unittest.TestCase):
    def test_write_matches_pyatv(self):
        for case in FX["tlv"]["write"]:
            with self.subTest(case["name"]):
                items = {k: bytes.fromhex(v) for k, v in case["items"]}
                self.assertEqual(C.tlv_write(items).hex(), case["tlv"])

    def test_read_matches_pyatv(self):
        for case in FX["tlv"]["read"]:
            with self.subTest(case["name"]):
                got = C.tlv_read(bytes.fromhex(case["tlv"]))
                self.assertEqual({str(k): v.hex() for k, v in got.items()}, case["items"])

    def test_a_truncated_value_is_refused(self):
        with self.assertRaises(ValueError):
            C.tlv_read(bytes([3, 9, 1, 2]))
        with self.assertRaises(ValueError):
            C.tlv_read(bytes([3]))


class FrameGolden(unittest.TestCase):
    def test_plain_frames_are_pyatvs(self):
        codec = C.FrameCodec()
        for case in FX["frames"]["send_plain"]:
            with self.subTest(case["name"]):
                self.assertEqual(codec.encode(case["type"], bytes.fromhex(case["payload"])).hex(), case["wire"])

    def test_plain_frames_read_from_chunks(self):
        codec, got = C.FrameCodec(), []
        for chunk in FX["frames"]["receive_plain"]["chunks"]:
            got.extend([t, p.hex()] for t, p in codec.feed(bytes.fromhex(chunk)))
        self.assertEqual(got, FX["frames"]["receive_plain"]["frames"])

    @needs_crypto
    def test_sealed_frames_are_pyatvs(self):
        codec = C.FrameCodec()
        codec.enable(bytes.fromhex(FX["frames"]["out_key"]), bytes.fromhex(FX["frames"]["in_key"]))
        for case in FX["frames"]["send_sealed"]:
            with self.subTest(case["name"]):
                self.assertEqual(codec.encode(case["type"], bytes.fromhex(case["payload"])).hex(), case["wire"])

    @needs_crypto
    def test_sealed_frames_read_from_chunks(self):
        codec, got = C.FrameCodec(), []
        codec.enable(bytes.fromhex(FX["frames"]["out_key"]), bytes.fromhex(FX["frames"]["in_key"]))
        for chunk in FX["frames"]["receive_sealed"]["chunks"]:
            got.extend([t, p.hex()] for t, p in codec.feed(bytes.fromhex(chunk)))
        self.assertEqual(got, FX["frames"]["receive_sealed"]["frames"])

    @needs_crypto
    def test_a_frame_that_does_not_open_is_an_error(self):
        codec = C.FrameCodec()
        codec.enable(bytes(32), bytes(32))
        with self.assertRaises(ValueError):
            codec.feed(bytes([8, 0, 0, 20]) + bytes(20))

    def test_a_frame_longer_than_the_limit_is_an_error(self):
        with self.assertRaises(ValueError):
            C.FrameCodec().feed(bytes([8, 0xFF, 0xFF, 0xFF]))

    def test_an_empty_payload_is_not_sealed_and_does_not_count(self):
        wire = FX["frames"]["send_sealed"]
        self.assertEqual(wire[0]["wire"], "01000000")        # NoOp, empty: header only, no tag
        self.assertEqual(wire[3]["wire"], "08000000")


class Credentials(unittest.TestCase):
    def test_the_four_part_string_parses(self):
        c = C.parse_credentials(SESSION["credentials"])
        self.assertEqual((len(c.ltpk), len(c.ltsk)), (32, 32))
        self.assertEqual(c.atv_id, bytes.fromhex(SECRET_PARTS[2]))
        self.assertEqual(c.client_id, bytes.fromhex(SECRET_PARTS[3]))

    def test_bad_strings_fall_back_and_never_echo(self):
        bad = ["", "zz:zz:zz:zz", "a:b", "00:11", SESSION["credentials"] + ":00", ":".join(SECRET_PARTS[:3]),
               ":".join(["ab" * 31] + SECRET_PARTS[1:]), None, 12, ":".join(SECRET_PARTS[:2] + ["", SECRET_PARTS[3]])]
        for text in bad:
            with self.subTest(text=str(text)[:12]):
                with self.assertRaises(C.CompanionFallback) as cm:
                    C.parse_credentials(text)
                self.assertEqual(cm.exception.stage, "credentials")
                shown = str(cm.exception) + repr(cm.exception)
                for part in SECRET_PARTS:
                    self.assertNotIn(part, shown)

    def test_the_legacy_two_part_string_is_not_used(self):
        with self.assertRaises(C.CompanionFallback):
            C.parse_credentials("%s:%s" % (SECRET_PARTS[3], SECRET_PARTS[1]))


def client_public_key() -> bytes:
    """The Ed25519 public key of the pairing's client, from its private key (the 2nd part of the credentials)."""
    c = C.load_crypto()
    return C._raw_public(c, c.Ed25519PrivateKey.from_private_bytes(bytes.fromhex(SECRET_PARTS[1])))


async def serving(**kw):
    server = F.FakeAppleTV(client_ltpk=client_public_key(), **kw)
    return server, await server.start()


def make_client(port, cls=C.CompanionClient, credentials=None):
    return cls(ADDRESS, port, credentials or SESSION["credentials"], SESSION["rp_id"], scripted_entropy)


@needs_crypto
class PairVerify(unittest.TestCase):
    def test_fixture_constants_are_the_fake_servers(self):
        self.assertEqual(SESSION["server_seed"], F.SERVER_SEED.hex())
        self.assertEqual(SESSION["server_identifier"], F.SERVER_IDENTIFIER)
        self.assertEqual(SESSION["credentials"], F.CLIENT_CREDENTIALS)
        self.assertEqual(SESSION["remote_sid"], F.REMOTE_SID)

    def test_the_two_auth_frames_and_the_replies_are_pyatvs(self):
        async def go():
            server, port = await serving()
            client = make_client(port)
            await client.connect()
            await client.aclose()
            await server.stop()
            return server
        server = run(go())
        recorded = [(e["dir"], e["type"], e["payload"]) for e in SESSION["log"][:4]]
        ours = [(d, t, p.hex()) for d, t, p in server.log[:4]]
        self.assertEqual(ours, recorded)                              # M1, M2, M3, M4: byte for byte
        self.assertTrue(server.auths[0].m3_ok)                       # the fake checked our M3 signature and it opened

    def test_the_session_keys_work_both_ways(self):
        async def go():
            server, port = await serving()
            client = make_client(port)
            await client.connect()
            state = await client.attention_state()
            await client.aclose()
            await server.stop()
            return state
        self.assertEqual(run(go()), 1)

    def refused(self, mode, seconds=None):
        async def go():
            server, port = await serving(verify=mode)
            client = make_client(port)
            old = C.REPLY_SECONDS
            if seconds:
                C.REPLY_SECONDS = seconds
            try:
                with self.assertRaises(C.CompanionFallback) as cm:
                    await client.connect()
            finally:
                C.REPLY_SECONDS = old
                await client.aclose()
                await server.stop()
            return cm.exception, server, client
        return run(go())

    def test_every_refused_pair_verify_falls_back(self):
        for mode, seconds in (("error", None), ("bad_signature", None), ("wrong_id", None), ("m4_error", None), ("drop", None), ("silent", 0.3)):
            with self.subTest(mode):
                exc, server, client = self.refused(mode, seconds)
                self.assertEqual(exc.stage, "verify")
                self.assertEqual(server.launches, 0)
                self.assertFalse(client.launch_written)
                shown = str(exc) + repr(exc)
                for part in SECRET_PARTS:
                    self.assertNotIn(part, shown)

    def test_nothing_listening_falls_back_at_the_first_step(self):
        async def go():
            server, port = await serving()
            await server.stop()
            client = make_client(port)
            with self.assertRaises(C.CompanionFallback) as cm:
                await client.connect()
            return cm.exception
        self.assertEqual(run(go()).stage, "tcp")

    def test_wrong_credentials_for_this_apple_tv_fall_back(self):
        other = ":".join([SECRET_PARTS[0], SECRET_PARTS[1], "aa" * 8, SECRET_PARTS[3]])    # an Apple TV with another id
        async def go():
            server, port = await serving()
            client = make_client(port, credentials=other)
            with self.assertRaises(C.CompanionFallback) as cm:
                await client.connect()
            await client.aclose()
            await server.stop()
            return cm.exception
        self.assertEqual(run(go()).stage, "verify")


@needs_crypto
class Commands(unittest.TestCase):
    def test_every_command_frame_is_what_pyatvs_client_sends(self):
        async def go():
            server, port = await serving(state=1)
            client = make_client(port, PinnedXid)
            await client.connect()
            await client.attention_state()
            await client.app_ids()
            await client.wake()
            await client.launch(LINK, 0.01)
            await client.aclose()
            await asyncio.sleep(0.05)
            await server.stop()
            return server
        server = run(go())
        ours = {}
        for d, t, p in server.log:
            if d == "in" and t == C.FRAME_E_OPACK:
                ours.setdefault(C.unpack(p)[0]["_i"], p.hex())      # the first frame of each name; _interest is the _iMC one
        recorded = {}
        for c in SESSION["commands"]:
            recorded.setdefault(c["name"], c["payload"])
        for name in ("_systemInfo", "_touchStart", "_sessionStart", "TVRCSessionStart", "_tiStart", "_interest", "FetchAttentionState",
                     "FetchLaunchableApplicationsEvent", "_hidC", "_launchApp", "_sessionStop", "_touchStop", "_tiStop"):
            with self.subTest(name):
                self.assertEqual(ours[name], recorded[name])

    def test_the_commands_a_play_does_not_need_are_not_sent(self):
        async def go():
            server, port = await serving(state=3)
            client = make_client(port)
            await client.connect()
            await client.app_ids()
            await client.launch(LINK, 0.01)
            await client.aclose()
            await asyncio.sleep(0.05)
            await server.stop()
            return [name for name, _ in server.commands]
        names = run(go())
        self.assertEqual(names, ["_systemInfo", "_touchStart", "_sessionStart", "TVRCSessionStart", "_tiStart",
                                 "FetchLaunchableApplicationsEvent", "_launchApp", "_sessionStop", "_touchStop", "_tiStop"])

    def test_the_launch_link_arrives_byte_for_byte(self):
        async def go():
            server, port = await serving()
            client = make_client(port)
            await client.connect()
            await client.launch(LINK, 0.01)
            await client.aclose()
            await server.stop()
            return server.launch_links
        self.assertEqual(run(go()), [LINK])

    def test_the_app_list_is_the_bundle_ids(self):
        async def go():
            server, port = await serving()
            client = make_client(port)
            await client.connect()
            ids = await client.app_ids()
            await client.aclose()
            await server.stop()
            return ids
        self.assertEqual(run(go()), set(SESSION["apps"]))

    def test_the_sleep_state_reads_and_an_unknown_state_is_none(self):
        async def go(state):
            server, port = await serving(state=state, silent=())
            client = make_client(port)
            await client.connect()
            got = await client.attention_state()
            await client.aclose()
            await server.stop()
            return got
        self.assertEqual(run(go(1)), 1)
        self.assertEqual(run(go(3)), 3)
        self.assertIsNone(run(go("asleep")))        # not a number: unknown, as pyatv's SystemStatus() would fail and leave it unknown

    def test_a_wake_wakes_and_the_wait_ends_when_it_is_up(self):
        async def go():
            server, port = await serving(state=1)
            client = make_client(port)
            await client.connect()
            await client.wake()
            up = await client.wait_awake(2, 0.01)
            await client.aclose()
            await server.stop()
            return up, server.state
        self.assertEqual(run(go()), (True, 3))

    def test_a_wake_that_does_not_take_ends_after_the_wait(self):
        async def go():
            server, port = await serving(state=1, wake_wakes=False)
            client = make_client(port)
            await client.connect()
            await client.wake()
            up = await client.wait_awake(0.2, 0.05)
            await client.aclose()
            await server.stop()
            return up
        self.assertFalse(run(go()))

    def test_events_and_other_replies_in_between_are_skipped(self):
        async def go():
            server, port = await serving()
            real = server._answer

            def noisy(conn, request):
                conn.send(C.FRAME_E_OPACK, C.pack({"_t": C.MESSAGE_EVENT, "_i": "TVSystemStatus", "_c": {"state": 3}}))
                conn.send(C.FRAME_E_OPACK, C.pack({"_t": C.MESSAGE_RESPONSE, "_x": 1, "_c": {}}))     # a reply to nothing we asked
                conn.send(C.FRAME_NOOP, b"")
                real(conn, request)
            server._answer = noisy
            client = make_client(port)
            await client.connect()
            ids = await client.app_ids()
            await client.aclose()
            await server.stop()
            return ids
        self.assertIn("com.firecore.infuse", run(go()))

    def test_probe_steps_never_reach_a_wake_or_a_launch(self):
        async def go():
            server, port = await serving(state=1)
            client = make_client(port)
            await client.connect()
            await client.attention_state()
            await client.app_ids()
            await client.aclose()
            await asyncio.sleep(0.05)
            await server.stop()
            return server, client
        server, client = run(go())
        names = [n for n, _ in server.commands]
        self.assertNotIn("_hidC", names)
        self.assertNotIn("_launchApp", names)
        self.assertEqual(server.launches, 0)
        self.assertFalse(client.launch_written)


@needs_crypto
class Fallbacks(unittest.TestCase):
    """Before the launch frame: CompanionFallback. After it: never a fallback and never a second send after a lost answer."""

    def fails(self, silent, call, stage):
        async def go():
            server, port = await serving(silent=silent)
            client = make_client(port)
            old = C.REPLY_SECONDS
            C.REPLY_SECONDS = 0.3
            try:
                with self.assertRaises(C.CompanionFallback) as cm:
                    await call(client)
            finally:
                C.REPLY_SECONDS = old
                await client.aclose()
                await server.stop()
            return cm.exception, server, client
        exc, server, client = run(go())
        self.assertEqual(exc.stage, stage)
        self.assertEqual(server.launches, 0)
        self.assertFalse(client.launch_written)

    def test_a_timeout_before_the_launch_frame_falls_back_at_every_step(self):
        async def connect(c):
            await c.connect()

        async def apps(c):
            await c.connect()
            await c.app_ids()

        async def state(c):
            await c.connect()
            await c.attention_state()

        async def wake(c):
            await c.connect()
            await c.wake()
        self.fails({"_systemInfo"}, connect, "session")
        self.fails({"_touchStart"}, connect, "session")
        self.fails({"_sessionStart"}, connect, "session")
        self.fails({"TVRCSessionStart"}, connect, "session")
        self.fails({"_tiStart"}, connect, "session")
        self.fails({"FetchLaunchableApplicationsEvent"}, apps, "apps")
        self.fails({"FetchAttentionState"}, state, "state")
        self.fails({"_hidC"}, wake, "wake")

    def test_an_empty_or_odd_app_list_falls_back(self):
        async def go(apps):
            server, port = await serving(apps=apps)
            client = make_client(port)
            await client.connect()
            try:
                await client.app_ids()
            finally:
                await client.aclose()
                await server.stop()
        with self.assertRaises(C.CompanionFallback):
            run(go({}))

    def test_an_error_reply_to_a_step_before_the_launch_falls_back(self):
        async def go():
            server, port = await serving()
            real = server._answer

            def failing(conn, request):
                if request["_i"] == "FetchLaunchableApplicationsEvent":
                    conn.send(C.FRAME_E_OPACK, C.pack({"_t": C.MESSAGE_RESPONSE, "_x": request["_x"], "_em": "no handler"}))
                else:
                    real(conn, request)
            server._answer = failing
            client = make_client(port)
            await client.connect()
            try:
                with self.assertRaises(C.CompanionFallback) as cm:
                    await client.app_ids()
            finally:
                await client.aclose()
                await server.stop()
            return cm.exception.stage
        self.assertEqual(run(go()), "apps")

    def launch_run(self, script, pause=0.05, drop_after=None):
        async def go():
            server, port = await serving(launches=script)
            client = make_client(port)
            old = C.LAUNCH_REPLY_SECONDS
            C.LAUNCH_REPLY_SECONDS = 0.3
            outcome = None
            try:
                await client.connect()
                if drop_after is not None:
                    asyncio.get_running_loop().call_later(drop_after, lambda: [c.transport.close() for c in list(server.open)])
                try:
                    await client.launch(LINK, pause)
                except Exception as e:  # noqa: BLE001
                    outcome = e
            finally:
                C.LAUNCH_REPLY_SECONDS = old
                await client.aclose()
                await asyncio.sleep(0.05)
                await server.stop()
            return outcome, server, client
        return run(go())

    def test_a_good_launch_sends_one_frame(self):
        outcome, server, client = self.launch_run(("ok",))
        self.assertIsNone(outcome)
        self.assertEqual(server.launches, 1)
        self.assertTrue(client.launch_written)

    def test_an_error_reply_is_retried_once_and_then_works(self):
        outcome, server, _ = self.launch_run(("error", "ok"))
        self.assertIsNone(outcome)
        self.assertEqual(server.launch_links, [LINK, LINK])

    def test_two_error_replies_are_refused_after_exactly_two_frames(self):
        outcome, server, _ = self.launch_run(("error", "error", "ok"))
        self.assertIsInstance(outcome, C.LaunchRefused)
        self.assertEqual(server.launches, 2)

    def test_no_answer_to_the_launch_is_unconfirmed_and_never_sent_again(self):
        outcome, server, client = self.launch_run(("silent", "ok"))
        self.assertIsInstance(outcome, C.LaunchUnconfirmed)
        self.assertEqual(outcome.reason, "timeout")
        self.assertEqual(server.launches, 1)
        self.assertTrue(client.launch_written)

    def test_a_connection_lost_after_the_launch_frame_is_unconfirmed_and_never_sent_again(self):
        outcome, server, _ = self.launch_run(("drop", "ok"))
        self.assertIsInstance(outcome, C.LaunchUnconfirmed)
        self.assertEqual(outcome.reason, "lost")
        self.assertEqual(server.launches, 1)

    def test_a_connection_lost_during_the_pause_before_the_retry_is_not_a_fallback(self):
        outcome, server, _ = self.launch_run(("error", "ok"), pause=0.3, drop_after=0.1)
        self.assertIsInstance(outcome, C.LaunchUnconfirmed)
        self.assertEqual(server.launches, 1)

    def test_messages_of_every_failure_hold_no_link_address_or_credential(self):
        outcomes = [self.launch_run(("silent",))[0], self.launch_run(("drop",))[0], self.launch_run(("error", "error"))[0]]
        for e in outcomes:
            shown = str(e) + repr(e) + repr(e.args)
            for secret in SECRET_PARTS + [LINK, ADDRESS, SESSION["rp_id"], "infuse"]:
                self.assertNotIn(secret, shown)

    def test_a_launch_on_a_closed_client_sends_nothing_and_falls_back(self):
        async def go():
            server, port = await serving()
            client = make_client(port)
            await client.connect()
            await client.aclose()
            try:
                await client.launch(LINK, 0.01)
            except C.CompanionFallback as e:
                return e, server, client
            finally:
                await server.stop()
        exc, server, client = run(go())
        self.assertEqual(exc.stage, "closed")
        self.assertFalse(client.launch_written)
        self.assertEqual(server.launches, 0)


if __name__ == "__main__":
    unittest.main(verbosity=1)
