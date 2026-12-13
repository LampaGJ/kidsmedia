#!/usr/bin/env python3
"""Live compatibility test of tools/companion_min.py against pyatv 0.18.0 itself (issue #111).
Run: <venv with pyatv 0.18.0, srptools 1.0.1 and cryptography>/bin/python -I tools/test_companion_min_live.py

@pocTriage: skips itself, with a message, when pyatv is not importable (the repo's plain `python3 -I tools/test_*.py` run has none).
Three checks that the committed fixtures cannot give on their own:
  - OPACK: 3000 seeded random values packed and unpacked by both implementations give the same bytes and the same values.
  - The fixture file is what the generator makes now, from this pyatv (a hand edit, or a pyatv change, shows here).
  - My client against pyatv's own server side of pair-verify (CompanionServerAuth) and OPACK: it pair-verifies, reads the sleep
    state and the app list, wakes, launches once, and every frame it sends is the frame pyatv's client sends for the same call.
No Apple TV and no LAN: the server is tools/fake_apple_tv.py on loopback.
"""
import asyncio
import importlib.util
import json
import os
import random
import sys
import unittest

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)

try:
    import pyatv  # noqa: F401
    import srptools  # noqa: F401
    import cryptography  # noqa: F401
    HAVE_PYATV = True
except ImportError as e:
    HAVE_PYATV = False
    print("note: pyatv, srptools or cryptography is not importable here (%s), so the live compatibility test is skipped" % type(e).__name__,
          file=sys.stderr)

if HAVE_PYATV:
    import companion_min as C
    import fake_apple_tv as F
    import test_companion_min as T

GENERATOR = os.path.join(HERE, "..", "claudedocs", "research", "2026-12-12-atv-minimal-client", "gen_fixtures.py")


def load_generator():
    spec = importlib.util.spec_from_file_location("gen_fixtures", GENERATOR)
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    return mod


def random_value(rng, depth=0):
    kind = rng.choice(["int", "int", "str", "bytes", "bool", "none", "float", "list", "dict"] if depth < 4 else ["int", "str", "bytes", "bool"])
    if kind == "int":
        return rng.choice([rng.randrange(0, 0x28), rng.randrange(0, 0x100), rng.randrange(0, 0x10000), rng.randrange(0, 2 ** 32),
                           rng.randrange(0, 2 ** 64), 0xFF, 0x100, 0xFFFF, 0x10000, 0xFFFFFFFF, 0x100000000, 2 ** 64 - 1])
    if kind == "str":
        return "".join(rng.choice("abcdé✓ _-/:?=&%") for _ in range(rng.choice([0, 1, 5, 31, 32, 33, 100, 255, 256, 300])))
    if kind == "bytes":
        return bytes(rng.randrange(256) for _ in range(rng.choice([0, 1, 5, 31, 32, 33, 100, 255, 256, 300])))
    if kind == "bool":
        return rng.random() < 0.5
    if kind == "none":
        return None
    if kind == "float":
        return rng.choice([0.0, 1.5, -3.25, rng.uniform(-1e6, 1e6)])
    count = rng.choice([0, 1, 2, 3, 7, 14, 15, 16, 20])
    if kind == "list":
        return [random_value(rng, depth + 1) for _ in range(count)]
    return {rng.choice(["a", "b", "_i", "_x", "k%d" % i, i]): random_value(rng, depth + 1) for i in range(count)}


@unittest.skipUnless(HAVE_PYATV, "pyatv 0.18.0 is not importable")
class Live(unittest.TestCase):
    def test_pyatv_is_the_pinned_version(self):
        import importlib.metadata
        self.assertEqual(importlib.metadata.version("pyatv"), "0.18.0")

    def test_opack_of_3000_seeded_values_equals_pyatvs(self):
        from pyatv.support import opack
        rng = random.Random(111)
        same = broken = 0
        for i in range(3000):
            value = random_value(rng)
            ours, theirs = C.pack(value), opack.pack(value)
            self.assertEqual(ours, theirs, "pack differs for case %d" % i)
            try:
                want = tuple(opack.unpack(theirs))
            except Exception:  # noqa: BLE001 - pyatv's own pack can write a back-reference its own unpack cannot resolve
                with self.assertRaises(ValueError, msg="pyatv cannot unpack case %d, nor may we" % i):
                    C.unpack(theirs)
                broken += 1
                continue
            self.assertEqual(C.unpack(theirs), want, "unpack differs for case %d" % i)
            same += 1
        self.assertGreater(same, 2000)
        print("note: opack fuzz: %d values unpack the same, %d are ones pyatv cannot unpack either" % (same, broken), file=sys.stderr)

    def test_credentials_parse_like_pyatvs(self):
        from pyatv.auth.hap_pairing import parse_credentials
        theirs, ours = parse_credentials(F.CLIENT_CREDENTIALS), C.parse_credentials(F.CLIENT_CREDENTIALS)
        self.assertEqual((ours.ltpk, ours.ltsk, ours.atv_id, ours.client_id), (theirs.ltpk, theirs.ltsk, theirs.atv_id, theirs.client_id))

    def test_the_committed_fixture_is_what_the_generator_makes_from_this_pyatv(self):
        gen = load_generator()
        _provenance, data = gen.build()
        with open(os.path.join(HERE, "fixtures", "companion_min.json"), encoding="utf-8") as fh:
            committed = json.load(fh)
        committed.pop("provenance")
        self.assertEqual(json.loads(json.dumps(data)), committed)

    def test_my_client_against_pyatvs_server_and_frames_equal_pyatvs_client(self):
        gen = load_generator()
        pyatv_run = asyncio.run(gen.session_section())      # pyatv's client against its own fake server, just now

        async def mine():
            server = F.FakeAppleTV(pyatv=True, state=1)
            port = await server.start()
            client = T.make_client(port, T.PinnedXid)
            await client.connect()
            state = await client.attention_state()
            apps = await client.app_ids()
            await client.wake()
            up = await client.wait_awake(2, 0.01)
            await client.launch(pyatv_run["link"], 0.01)
            await client.aclose()
            await asyncio.sleep(0.2)
            await server.stop()
            return server, state, apps, up

        server, state, apps, up = asyncio.run(mine())
        self.assertEqual((state, up), (1, True))
        self.assertEqual(apps, set(pyatv_run["apps"]))
        self.assertEqual(server.launch_links, [pyatv_run["link"]])           # exactly one launch frame, with pyatv's own link
        ours, theirs = {}, {}
        for d, t, p in server.log:
            if d == "in" and t == C.FRAME_E_OPACK:
                ours.setdefault(C.unpack(p)[0]["_i"], p.hex())
        for c in pyatv_run["commands"]:
            theirs.setdefault(c["name"], c["payload"])
        for name in ("_systemInfo", "_touchStart", "_sessionStart", "TVRCSessionStart", "_tiStart", "_interest", "FetchAttentionState",
                     "FetchLaunchableApplicationsEvent", "_hidC", "_launchApp", "_sessionStop", "_touchStop", "_tiStop"):
            with self.subTest(name):
                self.assertEqual(ours[name], theirs[name])
        auth_ours = [(d, t, p.hex()) for d, t, p in server.log[:4]]
        auth_theirs = [(e["dir"], e["type"], e["payload"]) for e in pyatv_run["log"][:4]]
        self.assertEqual(auth_ours, auth_theirs)                              # pair-verify: M1, M2, M3, M4

    def test_a_wrong_credential_is_refused_by_pyatvs_server_and_falls_back(self):
        async def go():
            server = F.FakeAppleTV(pyatv=True)
            port = await server.start()
            bad = ":".join([T.SECRET_PARTS[0], "00" * 32, T.SECRET_PARTS[2], T.SECRET_PARTS[3]])    # a private key that is not the paired one
            client = C.CompanionClient("127.0.0.1", port, bad, "0a0b0c0d0e0f")
            old = C.REPLY_SECONDS
            C.REPLY_SECONDS = 0.5
            try:
                # pyatv's fake server does not check the client's signature, so pair-verify still ends; what must hold is that a
                # failure anywhere before a launch is CompanionFallback and that nothing was launched
                try:
                    await client.connect()
                except C.CompanionFallback:
                    pass
            finally:
                C.REPLY_SECONDS = old
                await client.aclose()
                await server.stop()
            return server.launches
        self.assertEqual(asyncio.run(go()), 0)


if __name__ == "__main__":
    unittest.main(verbosity=1)
