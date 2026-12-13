"""A fake Apple TV on loopback, for the tests of tools/companion_min.py (issue #111). Test support only: nothing in the product imports it.

@pocTriage: it speaks the server side of the Companion protocol just far enough for a play: pair-verify, the encrypted frame
stream, and canned answers to _systemInfo, _sessionStart, TVRCSessionStart, FetchAttentionState, FetchLaunchableApplicationsEvent,
_hidC and _launchApp. It records every frame it receives (plaintext) and every frame it sends, and counts the launch frames, so a test
can say "the launch frame arrived exactly once".

Two flavours share the connection code:
  FakeAppleTV(...)        pair-verify written here with `cryptography` only (it follows pyatv 0.18.0 protocols/companion/server_auth.py,
                          and it also checks the client's signature, which pyatv's fake does not); runs wherever `cryptography` is.
  FakeAppleTV(pyatv=True) pair-verify by pyatv's own CompanionServerAuth and OPACK; needs pyatv 0.18.0 and srptools.

Scripted behaviour (constructor): verify (how pair-verify ends: ok, error, bad_signature, wrong_id, silent, drop, m4_error), launches
(one entry per _launchApp frame: ok, error, silent, drop), state (the FetchAttentionState answer; a wake sets it to 3 unless
wake_wakes is False), silent (command names that get no answer), apps (the app list).
"""
from __future__ import annotations

import asyncio
import os
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
if HERE not in sys.path:
    sys.path.insert(0, HERE)
import companion_min as C  # noqa: E402

# pyatv 0.18.0 auth/server_auth.py constants (its own test fixtures: public, not anyone's credentials)
SERVER_SEED = 32 * b"\xaa"
SERVER_IDENTIFIER = "5D797FD3-3538-427E-A47B-A32FC6CF3A6A"
CLIENT_CREDENTIALS = (
    "E734EA6C2B6257DE72355E472AA05A4C487E6B463C029ED306DF2F01B5636B58:"
    "80FD8265B0748DA90BC5C5294DABE394D3D47199994AE96AC73EE45C783537B1:"
    "35443739374644332D333533382D343237452D413437422D41333246433643463"
    "3413641:34443739374644332D333533382D343237452D413437422D413332464"
    "336434633413641"
)
DEFAULT_APPS = {"com.firecore.infuse": "Infuse", "com.apple.TVMusic": "Music", "com.apple.TVSettings": "Settings"}
REMOTE_SID = 0x11223344


class MiniAuth:
    """Server side of pair-verify with `cryptography` (pyatv server_auth.py _m1_verify and _m3_verify), plus a check of M3."""

    def __init__(self, conn, seed=SERVER_SEED, unique_id=SERVER_IDENTIFIER, client_ltpk=None, mode="ok"):
        self.conn, self.seed, self.unique_id, self.mode = conn, seed, unique_id.encode(), mode
        self.client_ltpk = client_ltpk
        self.out_key = self.in_key = self.session = None
        self.client_pub = self.server_pub = None
        self.m3_ok = None

    def handle(self, frame_type: int, data: dict) -> None:
        tlv = C.tlv_read(data["_pd"])
        seqno = tlv[C.TLV_SEQNO][0]
        if seqno == 1:
            self._m1(tlv)
        elif seqno == 3:
            self._m3(tlv)

    def _m1(self, tlv) -> None:
        c = C.load_crypto()
        if self.mode == "silent":
            return
        if self.mode == "drop":
            self.conn.transport.close()
            return
        verify = c.X25519PrivateKey.from_private_bytes(self.seed)
        self.server_pub = C._raw_public(c, verify)
        self.client_pub = tlv[C.TLV_PUBLIC_KEY]
        shared = verify.exchange(c.X25519PublicKey.from_public_bytes(self.client_pub))
        self.session = c.ChaCha20Poly1305(C.hkdf_expand("Pair-Verify-Encrypt-Salt", "Pair-Verify-Encrypt-Info", shared))
        signer = c.Ed25519PrivateKey.from_private_bytes(self.seed if self.mode != "bad_signature" else bytes(range(32)))
        ident = self.unique_id if self.mode != "wrong_id" else b"another-device"
        signature = signer.sign(self.server_pub + self.unique_id + self.client_pub)
        sealed = self.session.encrypt(b"\x00\x00\x00\x00PV-Msg02", C.tlv_write({C.TLV_IDENTIFIER: ident, C.TLV_SIGNATURE: signature}), None)
        self.out_key = C.hkdf_expand("", "ServerEncrypt-main", shared)
        self.in_key = C.hkdf_expand("", "ClientEncrypt-main", shared)
        if self.mode == "error":
            reply = C.tlv_write({C.TLV_SEQNO: b"\x02", C.TLV_ERROR: b"\x02"})
        else:
            reply = C.tlv_write({C.TLV_SEQNO: b"\x02", C.TLV_PUBLIC_KEY: self.server_pub, C.TLV_ENCRYPTED: sealed})
        self.conn.send(C.FRAME_PV_NEXT, C.pack({"_pd": reply}))

    def _m3(self, tlv) -> None:
        c = C.load_crypto()
        try:
            opened = C.tlv_read(self.session.decrypt(b"\x00\x00\x00\x00PV-Msg03", tlv[C.TLV_ENCRYPTED], None))
            if self.client_ltpk is not None:
                c.Ed25519PublicKey.from_public_bytes(self.client_ltpk).verify(
                    opened[C.TLV_SIGNATURE], self.client_pub + opened[C.TLV_IDENTIFIER] + self.server_pub)
            self.m3_ok = True
        except Exception:  # noqa: BLE001
            self.m3_ok = False
        if self.mode == "m4_error" or not self.m3_ok:
            self.conn.send(C.FRAME_PV_NEXT, C.pack({"_pd": C.tlv_write({C.TLV_SEQNO: b"\x04", C.TLV_ERROR: b"\x02"})}))
            return
        self.conn.send(C.FRAME_PV_NEXT, C.pack({"_pd": C.tlv_write({C.TLV_SEQNO: b"\x04"})}))
        self.conn.enable(self.out_key, self.in_key)


class _Conn(asyncio.Protocol):
    """One connection: frames in and out, sealed once the auth object enables it."""

    def __init__(self, hub):
        self.hub = hub
        self.transport = None
        self.buffer = b""
        self.out = self.inn = None
        self.out_count = self.in_count = 0
        self.auth = None

    def connection_made(self, transport):
        self.transport = transport
        self.hub.connections += 1
        self.hub.open.append(self)
        self.auth = self.hub.make_auth(self)

    def connection_lost(self, exc):
        if self in self.hub.open:
            self.hub.open.remove(self)

    def eof_received(self):
        return None

    def data_received(self, data):
        self.buffer += data
        while len(self.buffer) >= 4:
            length = int.from_bytes(self.buffer[1:4], "big")
            if len(self.buffer) < 4 + length:
                break
            header, payload = self.buffer[:4], self.buffer[4:4 + length]
            self.buffer = self.buffer[4 + length:]
            sealed = self.inn is not None and bool(payload)
            if sealed:
                payload = self.inn.decrypt(self.in_count.to_bytes(12, "little"), payload, header)
                self.in_count += 1
            self.hub.on_frame(self, header[0], payload, sealed)

    def send(self, frame_type: int, payload: bytes) -> None:
        if self.transport is None or self.transport.is_closing():
            return
        length = len(payload) + (16 if self.out is not None and payload else 0)
        header = bytes([frame_type]) + length.to_bytes(3, "big")
        body = payload
        if self.out is not None and payload:
            body = self.out.encrypt(self.out_count.to_bytes(12, "little"), payload, header)
            self.out_count += 1
        self.hub.log.append(("out", frame_type, payload))
        self.transport.write(header + body)

    def enable(self, out_key: bytes, in_key: bytes) -> None:
        c = C.load_crypto()
        self.out, self.inn = c.ChaCha20Poly1305(out_key), c.ChaCha20Poly1305(in_key)


class FakeAppleTV:
    def __init__(self, *, pyatv: bool = False, verify: str = "ok", launches=("ok",), state: int = 1, wake_wakes: bool = True,
                 silent=(), apps=None, client_ltpk=None):
        self.pyatv = pyatv
        self.verify = verify
        self.launch_script = list(launches)
        self.state = state
        self.wake_wakes = wake_wakes
        self.silent = set(silent)
        self.apps = dict(DEFAULT_APPS if apps is None else apps)
        self.client_ltpk = client_ltpk
        self.log = []            # [("in" | "out", frame type, plaintext payload)] in order
        self.commands = []       # [(command name, content)] for the E_OPACK requests, in order
        self.launch_links = []   # the _urlS of every _launchApp frame
        self.connections = 0
        self.open = []
        self.server = None
        self.auths = []
        if pyatv:
            import pyatv.support.opack as py_opack
            self._pack, self._unpack = py_opack.pack, py_opack.unpack
        else:
            self._pack, self._unpack = C.pack, C.unpack

    @property
    def launches(self) -> int:
        return len(self.launch_links)

    def make_auth(self, conn):
        if self.pyatv:
            return _pyatv_auth(conn, self)
        auth = MiniAuth(conn, client_ltpk=self.client_ltpk, mode=self.verify)
        self.auths.append(auth)
        return auth

    async def start(self) -> int:
        self.server = await asyncio.get_running_loop().create_server(lambda: _Conn(self), "127.0.0.1", 0)
        return self.server.sockets[0].getsockname()[1]

    async def stop(self) -> None:
        for conn in list(self.open):
            if conn.transport is not None:
                conn.transport.close()
        if self.server is not None:
            self.server.close()
            await self.server.wait_closed()

    # -- frames --

    def on_frame(self, conn, frame_type: int, payload: bytes, sealed: bool) -> None:
        self.log.append(("in", frame_type, payload))
        if frame_type in (C.FRAME_PV_START, C.FRAME_PV_NEXT):
            data, _ = self._unpack(payload)
            conn.auth.handle(frame_type, data)
        elif frame_type in C.OPACK_FRAMES and payload:
            request, _ = self._unpack(payload)
            if isinstance(request, dict) and request.get("_t") == C.MESSAGE_REQUEST:
                self._answer(conn, request)

    def _answer(self, conn, request: dict) -> None:
        name, content, xid = request.get("_i"), request.get("_c") or {}, request.get("_x")
        self.commands.append((name, content))
        if name in self.silent:
            return
        reply = {"_t": C.MESSAGE_RESPONSE, "_x": xid}
        if name == "_launchApp":
            self.launch_links.append(content.get("_urlS"))
            how = self.launch_script.pop(0) if self.launch_script else "ok"
            if how == "silent":
                return
            if how == "drop":
                conn.transport.close()
                return
            if how == "error":
                reply["_em"] = "launch failed"
                conn.send(C.FRAME_E_OPACK, self._pack(reply))
                return
            reply["_c"] = {}
        elif name == "_sessionStart":
            reply["_c"] = {"_sid": REMOTE_SID}
        elif name == "FetchAttentionState":
            reply["_c"] = {"state": self.state}
        elif name == "FetchLaunchableApplicationsEvent":
            reply["_c"] = dict(self.apps)
        elif name == "_hidC":
            if self.wake_wakes and content.get("_hidC") == 13:
                self.state = 3
            reply["_c"] = {}
        else:
            reply["_c"] = {}
        conn.send(C.FRAME_E_OPACK, self._pack(reply))


def _pyatv_auth(conn, hub):
    """The server side of pair-verify by pyatv's own CompanionServerAuth."""
    from pyatv.protocols.companion.connection import FrameType
    from pyatv.protocols.companion.server_auth import CompanionServerAuth
    from pyatv.support import opack

    class Auth(CompanionServerAuth):
        def send_to_client(self, frame_type, data):
            conn.send(frame_type.value, opack.pack(data))

        def enable_encryption(self, output_key, input_key):
            conn.enable(output_key, input_key)

        def handle(self, frame_type, data):
            self.handle_auth_frame(FrameType(frame_type), data)

    return Auth("Fake Apple TV")
