#!/usr/bin/env python3
"""Generate tools/fixtures/companion_min.json from pyatv 0.18.0 (issue #111). Run it in a venv that has pyatv and srptools:

    uv venv /tmp/atv-min-venv --python 3.13
    uv pip install --python /tmp/atv-min-venv/bin/python pyatv==0.18.0 srptools==1.0.1 cryptography
    /tmp/atv-min-venv/bin/python -I claudedocs/research/2026-12-12-atv-minimal-client/gen_fixtures.py

@pocTriage: a fixture is the committed output of this committed script from a pinned input (pyatv 0.18.0). Nothing here reads the clock,
the network or a real pairing file: every key is a seed written below, the OPACK corpus is written below, the Apple TV is
tools/fake_apple_tv.py on loopback with pyatv's own server_auth. tools/test_companion_min_live.py rebuilds the data and compares it
with the committed file, so a hand edit or a pyatv change shows at once.

The file holds, in this order:
  opack     value -> pack bytes (pyatv opack.pack), and raw bytes -> unpack result (pyatv opack.unpack)
  tlv       dict -> write_tlv bytes, bytes -> read_tlv dict
  frames    what pyatv's CompanionConnection puts on the wire (plain and sealed), and what it hands up when fed chunks
  session   the whole conversation of pyatv's client with its own fake server: connect, app list, wake, launch, close
"""
from __future__ import annotations

import asyncio
import hashlib
import importlib.metadata
import json
import os
import struct
import sys
import types
import uuid
from ipaddress import IPv4Address

HERE = os.path.dirname(os.path.abspath(__file__))
REPO = os.path.abspath(os.path.join(HERE, "..", "..", ".."))
sys.path.insert(0, os.path.join(REPO, "tools"))
OUT = os.path.join(REPO, "tools", "fixtures", "companion_min.json")

LINK_URL = "http://192.168.68.54/media/Movies/Up/Up%20%281080p%20HD%29.mp4"
RP_ID = "0a0b0c0d0e0f"
VERIFY_SEED = bytes(range(1, 33))         # the X25519 private key of pyatv's client (its second os.urandom(32))
XID_START = 0x1000
LOCAL_SID = 0x01020304
OUT_KEY, IN_KEY = bytes(range(32)), bytes(range(32, 64))


# --- tagged JSON for Python values ----------------------------------------------------------------------------------------------

def tag(value):
    if value is None:
        return ["null"]
    if isinstance(value, bool):
        return ["bool", value]
    if isinstance(value, int):
        return ["int", str(int(value))]
    if isinstance(value, float):
        return ["float", struct.pack("<d", value).hex()]
    if isinstance(value, str):
        if len(value) > 2000:      # a long value is kept as its recipe, so the fixture stays small
            assert set(value) == {"a"}
            return ["str-repeat", "a", len(value)]
        return ["str", value]
    if isinstance(value, bytes):
        if len(value) > 2000:
            assert value == bytes(i % 256 for i in range(len(value)))
            return ["bytes-pattern", len(value)]
        return ["bytes", value.hex()]
    if isinstance(value, uuid.UUID):
        return ["uuid", value.bytes.hex()]
    if isinstance(value, list):
        return ["list", [tag(v) for v in value]]
    if isinstance(value, dict):
        return ["dict", [[tag(k), tag(v)] for k, v in value.items()]]
    raise TypeError(type(value))


# --- OPACK ----------------------------------------------------------------------------------------------------------------------

def opack_corpus():
    cases = {}

    def add(name, value):
        cases[name] = value
    add("null", None)
    add("true", True)
    add("false", False)
    for n in (0, 1, 7, 0x27, 0x28, 0x29, 0xFF, 0x100, 0xFFFF, 0x10000, 0xFFFFFF, 0x1000000, 0xFFFFFFFF, 0x100000000, 0xFFFFFFFFFFFFFFFF):
        add("int-%x" % n, n)
    for f in (0.0, 1.5, -2.25, 3.141592653589793, 1e300):
        add("float-%r" % f, f)
    for n in (0, 1, 31, 32, 33, 255, 256, 65535, 65536, 70000):
        add("str-len-%d" % n, "a" * n)
    add("str-unicode", "héllo ✓ \U0001F3AC")
    for n in (0, 1, 31, 32, 33, 255, 256, 65535, 65536):
        add("bytes-len-%d" % n, bytes(range(256)) * (n // 256) + bytes(range(n % 256)))
    add("uuid", uuid.UUID("12345678-1234-5678-1234-567812345678"))
    for n in (0, 1, 3, 14, 15, 16, 20):
        add("list-len-%d" % n, [i * 3 for i in range(n)])
    for n in (0, 1, 3, 14, 15, 16, 20):
        add("dict-len-%d" % n, {"k%d" % i: i for i in range(n)})
    add("nested", {"a": [1, 2, {"b": [True, False, None, 2.5, "x", b"yz"]}], "c": {"d": {"e": []}}})
    # UIDs (back-references): a value packed before is replaced by its index
    add("uid-string-repeat", ["abc", "abc", "abc", "xyz", "abc", "xyz"])
    add("uid-in-dict", {"_i": "_hidC", "_t": 2, "_c": {"_hidC": 13, "_hBtS": 2}, "k1": "_hidC", "k2": {"_hidC": 13, "_hBtS": 2}})
    add("uid-index-over-32", ["item-%03d" % i for i in range(40)] + ["item-035", "item-039", "item-000"])
    add("uid-index-over-255", ["item-%04d" % i for i in range(300)] + ["item-0299", "item-0256", "item-0001", "item-0033"])
    add("uid-bytes", [b"\x01\x02\x03", b"\x01\x02\x03", b"\x04"])
    add("uid-nested-dict", [{"a": 1, "b": 2}, {"a": 1, "b": 2}, {"b": 2, "a": 1}])
    # the shapes of the frames a play sends
    link = None
    try:
        import atv_bridge
        link = atv_bridge.deep_link(LINK_URL, 123.7)
    except Exception:  # noqa: BLE001
        link = "infuse://x-callback-url/play?url=http%3A%2F%2F192.168.68.54%2Fmedia%2FMovies%2FUp%2FUp%2520%25281080p%2520HD%2529.mp4&position=123"
    add("frame-launch", {"_i": "_launchApp", "_t": 2, "_c": {"_urlS": link}, "_x": 4101})
    add("frame-hid-wake", {"_i": "_hidC", "_t": 2, "_c": {"_hBtS": 2, "_hidC": 13}, "_x": 4100})
    add("frame-system-info", {"_i": "_systemInfo", "_t": 2, "_c": {
        "_bf": 0, "_cf": 512, "_clFl": 128, "_i": RP_ID, "_idsID": b"4D797FD3-3538-427E-A47B-A32FC6CF3A6A", "_pubID": "FF:70:79:61:74:76",
        "_sf": 256, "_sv": "170.18", "model": "iPhone10,6", "name": "pyatv"}, "_x": 4098})
    return cases


def opack_decode_inputs():
    """Raw bytes written here (the generator's input); the expected value comes from pyatv's unpack."""
    f32 = struct.pack("<f", 1.5)
    return {
        "float32": b"\x35" + f32,
        "absolute-time": b"\x06" + (1234567890).to_bytes(8, "little"),
        "int-2-byte": b"\x31\x2c\x01",
        "int-4-byte-small": b"\x32\x05\x00\x00\x00",
        "int-8-byte-small": b"\x33\x05" + b"\x00" * 7,
        "int-16-byte": b"\x34" + (2**100).to_bytes(16, "little"),
        "str-2-byte-len": b"\x62\x03\x00abc",
        "str-3-byte-len": b"\x63\x03\x00\x00abc",
        "str-4-byte-len": b"\x64\x03\x00\x00\x00abc",
        "bytes-2-byte-len": b"\x92\x03\x00\x01\x02\x03",
        "bytes-4-byte-len": b"\x93\x03\x00\x00\x00\x01\x02\x03",
        "bytes-8-byte-len": b"\x94\x03" + b"\x00" * 7 + b"\x01\x02\x03",
        "endless-list": bytes([0xDF]) + b"\x09\x0a\x0b" + b"\x03",
        "endless-dict": bytes([0xEF]) + b"\x41a\x09\x41b\x0a" + b"\x03",
        "uid-direct": b"\xd3\x43abc\xa0\xa0",
        "uid-one-byte-index": b"\xe2\x41a\x41b\xa0" + b"\x04",
        "remainder": b"\x09\x04\x04",
        "list-then-bytes": b"\xd2\x09\x71\xff\x03",
        "float-after-uid": b"\xd3\x36" + struct.pack("<d", 2.5) + b"\xa0\x36" + struct.pack("<d", 2.5),
        "error-empty": b"",
        "error-stray-terminator": b"\x03",
        "error-unknown-tag": b"\x07",
        "error-endless-unterminated": b"\xdf\x09",
    }


def opack_section():
    from pyatv.support import opack
    packs = []
    for name, value in opack_corpus().items():
        raw = opack.pack(value)
        back, rest = opack.unpack(raw)
        if len(raw) > 2000:        # the bytes are kept as a length, a hash and the first 64 bytes
            assert back == value and rest == b""
            packs.append({"name": name, "value": tag(value), "packed_len": len(raw), "packed_sha256": hashlib.sha256(raw).hexdigest(),
                          "packed_head": raw[:64].hex()})
            continue
        packs.append({"name": name, "value": tag(value), "packed": raw.hex(), "unpacked": tag(back), "rest": rest.hex()})
    unpacks = []
    for name, raw in opack_decode_inputs().items():
        try:
            value, rest = opack.unpack(raw)
            unpacks.append({"name": name, "input": raw.hex(), "value": tag(value), "rest": rest.hex()})
        except Exception:  # noqa: BLE001
            unpacks.append({"name": name, "input": raw.hex(), "error": True})
    return {"pack": packs, "unpack": unpacks}


# --- TLV8 -----------------------------------------------------------------------------------------------------------------------

def tlv_section():
    from pyatv.auth.hap_tlv8 import read_tlv, write_tlv
    writes = []
    cases = {
        "one": [[6, b"\x01"]],
        "two": [[6, b"\x01"], [3, bytes(range(32))]],
        "empty-value": [[6, b""], [3, b"\x09"]],
        "long-300": [[5, bytes(range(256)) + bytes(range(44))]],
        "long-510": [[5, b"\xaa" * 510], [6, b"\x03"]],
        "long-511": [[5, b"\xbb" * 511]],
    }
    for name, items in cases.items():
        raw = write_tlv({k: v for k, v in items})
        writes.append({"name": name, "items": [[k, v.hex()] for k, v in items], "tlv": raw.hex()})
    reads = []
    for name, raw in {
        "joined-chunks": write_tlv({5: b"\xcc" * 600, 6: b"\x02"}),
        "error": bytes([6, 1, 2, 7, 1, 2]),
        "repeat-tag": bytes([1, 2, 0xAA, 0xBB, 1, 1, 0xCC]),
    }.items():
        reads.append({"name": name, "tlv": raw.hex(), "items": {str(k): v.hex() for k, v in read_tlv(raw).items()}})
    return {"write": writes, "read": reads}


# --- Frames ---------------------------------------------------------------------------------------------------------------------

class _Transport:
    def __init__(self):
        self.written = []

    def write(self, data):
        self.written.append(bytes(data))

    def close(self):
        pass


def frames_section():
    from pyatv.protocols.companion.connection import CompanionConnection, FrameType
    from pyatv.support import chacha20

    def sender(encrypted):
        conn = CompanionConnection(None, "127.0.0.1", 1)
        conn.transport = _Transport()
        if encrypted:
            conn.enable_encryption(OUT_KEY, IN_KEY)
        return conn

    send_cases = [("NoOp", 1, b""), ("PV_Start", 5, b"\x01\x02\x03"), ("E_OPACK", 8, bytes(range(200))), ("E_OPACK-empty", 8, b""),
                  ("E_OPACK-300", 8, bytes(range(256)) + bytes(range(44))), ("U_OPACK", 7, b"\xe1\x41a\x41b")]
    out = {"out_key": OUT_KEY.hex(), "in_key": IN_KEY.hex(), "send_plain": [], "send_sealed": [], "receive_plain": None, "receive_sealed": None}
    for encrypted, key in ((False, "send_plain"), (True, "send_sealed")):
        conn = sender(encrypted)
        for name, ftype, payload in send_cases:
            conn.send(FrameType(ftype), payload)
        out[key] = [{"name": n, "type": t, "payload": p.hex(), "wire": w.hex()}
                    for (n, t, p), w in zip(send_cases, conn.transport.written)]

    class Listener:
        def __init__(self):
            self.frames = []

        def frame_received(self, frame_type, data):
            self.frames.append([frame_type.value, data.hex()])

    for encrypted, key in ((False, "receive_plain"), (True, "receive_sealed")):
        server = chacha20.Chacha20Cipher(IN_KEY, OUT_KEY, nonce_length=12)   # the Apple TV seals with the key the client reads with
        wire = b""
        for name, ftype, payload in send_cases:
            length = len(payload) + (16 if encrypted and payload else 0)
            header = bytes([ftype]) + length.to_bytes(3, "big")
            body = server.encrypt(payload, aad=header) if encrypted and payload else payload
            wire += header + body
        chunks, pos = [], 0
        for size in (1, 3, 5, 2, 40, 7, 300, 1, 1000):
            chunks.append(wire[pos:pos + size])
            pos += size
        chunks.append(wire[pos:])
        conn = CompanionConnection(None, "127.0.0.1", 1)
        listener = Listener()
        conn.set_listener(listener)
        if encrypted:
            conn.enable_encryption(OUT_KEY, IN_KEY)
        for chunk in chunks:
            if chunk:
                conn.data_received(chunk)
        out[key] = {"chunks": [c.hex() for c in chunks if c], "frames": listener.frames}
    return out


# --- The whole conversation of pyatv's client with its own fake server --------------------------------------------------------

async def session_section():
    import pyatv
    import pyatv.auth.hap_srp
    import pyatv.protocols.companion.api
    import pyatv.protocols.companion.protocol
    from pyatv.conf import AppleTV, ManualService
    from pyatv.const import Protocol
    from pyatv.storage.memory_storage import MemoryStorage
    import atv_bridge
    import fake_apple_tv as fake

    calls = []

    def urandom(n):
        calls.append(n)
        return b"\x11" * n if len(calls) == 1 else VERIFY_SEED   # the first key pyatv makes (signing) is never used by pair-verify

    def randint(lo, hi):
        return XID_START if hi == 2 ** 16 else LOCAL_SID

    saved = (pyatv.auth.hap_srp.os, pyatv.protocols.companion.api.randint, pyatv.protocols.companion.protocol.randint)
    pyatv.auth.hap_srp.os = types.SimpleNamespace(urandom=urandom)
    pyatv.protocols.companion.api.randint = randint
    pyatv.protocols.companion.protocol.randint = randint
    link = atv_bridge.deep_link(LINK_URL, 123.7)
    srv = fake.FakeAppleTV(pyatv=True, state=1)
    try:
        port = await srv.start()
        loop = asyncio.get_running_loop()
        conf = AppleTV(IPv4Address("127.0.0.1"), "Fake")
        conf.add_service(ManualService(fake.SERVER_IDENTIFIER, Protocol.Companion, port, {}, credentials=fake.CLIENT_CREDENTIALS))
        storage = MemoryStorage()
        settings = await storage.get_settings(conf)
        settings.info.rp_id = RP_ID
        atv = await pyatv.connect(conf, loop, storage=storage)
        apps = await atv.apps.app_list()
        await atv.power.turn_on()
        await atv.apps.launch_app(link)
        pending = atv.close()
        if pending:
            await asyncio.wait(pending, timeout=2)
        await asyncio.sleep(0.2)
    finally:
        pyatv.auth.hap_srp.os, pyatv.protocols.companion.api.randint, pyatv.protocols.companion.protocol.randint = saved
        await srv.stop()
    from pyatv.support import opack
    log = [{"dir": d, "type": t, "payload": p.hex()} for d, t, p in srv.log]
    commands = []
    for d, t, p in srv.log:
        if d == "in" and t == 8:
            data, _ = opack.unpack(p)
            commands.append({"name": data["_i"], "x": data["_x"], "payload": p.hex()})
    return {
        "credentials": fake.CLIENT_CREDENTIALS, "server_seed": fake.SERVER_SEED.hex(), "server_identifier": fake.SERVER_IDENTIFIER,
        "rp_id": RP_ID, "verify_seed": VERIFY_SEED.hex(), "xid_start": XID_START, "local_sid": LOCAL_SID, "remote_sid": fake.REMOTE_SID,
        "link": link, "apps": sorted(a.identifier for a in apps), "log": log, "commands": commands,
    }


def _sha256_of(path):
    with open(path, "rb") as fh:
        return hashlib.sha256(fh.read()).hexdigest()


def build():
    data = {
        "opack": opack_section(),
        "tlv": tlv_section(),
        "frames": frames_section(),
        "session": asyncio.run(session_section()),
    }
    provenance = {
        "pyatv": importlib.metadata.version("pyatv"),
        "generator": "claudedocs/research/2026-12-12-atv-minimal-client/gen_fixtures.py",
        "generator_sha256": _sha256_of(os.path.abspath(__file__)),
        "note": "generated; do not edit by hand. tools/test_companion_min_live.py rebuilds the data part and compares.",
    }
    return provenance, data


def main():
    provenance, data = build()
    os.makedirs(os.path.dirname(OUT), exist_ok=True)
    with open(OUT, "w", encoding="utf-8") as fh:
        json.dump({"provenance": provenance, **data}, fh, indent=1)
        fh.write("\n")
    print("wrote %s (%d bytes)" % (os.path.relpath(OUT, REPO), os.path.getsize(OUT)))


if __name__ == "__main__":
    main()
