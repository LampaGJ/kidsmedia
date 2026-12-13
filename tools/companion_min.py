"""A small Companion client: just what one Apple TV play needs (issue #111).

@pocTriage: used by tools/atv_bridge.py before it imports pyatv; covered by tools/test_companion_min.py (fixtures from pyatv 0.18.0,
a fake Apple TV on loopback) and tools/test_companion_min_live.py (against pyatv itself). It imports only the standard library and,
through load_crypto(), `cryptography`.

What it does, in order: open the connection to the Apple TV's Companion port, pair-verify with the stored credentials, tell the
Apple TV who is calling (_systemInfo, _sessionStart, TVRCSessionStart), read the sleep state (FetchAttentionState), list the apps
(FetchLaunchableApplicationsEvent), wake it (the HID wake button) and launch a link (_launchApp with _urlS). Pairing, the touch pad,
text input, event subscriptions, AirPlay, MRP, DMAP and RAOP are not here: pyatv and `atvremote` keep those.

The rule that no film starts twice. Any failure before the launch frame is written raises CompanionFallback: nothing has reached
the Apple TV that can start a film, so the caller may start again with pyatv. Once the launch frame is written (launch_written is
True) this module never falls back and never sends it again after a timeout or a lost connection (LaunchUnconfirmed). Only an
explicit error reply from the Apple TV (it answered, nothing launched) is retried, once, after a pause (LaunchRefused after the second).

No message in this module holds an address, an id, a link or a credential: exceptions carry a fixed word and nothing else.

Ported from pyatv 0.18.0 (https://github.com/postlund/pyatv), which is MIT licensed:

    The MIT License (MIT)

    Copyright (c) 2020 Pierre Ståhl

    Permission is hereby granted, free of charge, to any person obtaining a copy of this software and associated documentation files
    (the "Software"), to deal in the Software without restriction, including without limitation the rights to use, copy, modify,
    merge, publish, distribute, sublicense, and/or sell copies of the Software, and to permit persons to whom the Software is
    furnished to do so, subject to the following conditions:

    The above copyright notice and this permission notice shall be included in all copies or substantial portions of the Software.

    THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES
    OF MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE AUTHORS OR COPYRIGHT HOLDERS BE
    LIABLE FOR ANY CLAIM, DAMAGES OR OTHER LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM, OUT OF OR IN
    CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE SOFTWARE.

Which pyatv file each part follows:
    pack, unpack                      support/opack.py (the UID back-references of pack, every tag of unpack)
    tlv_read, tlv_write               auth/hap_tlv8.py (read_tlv, write_tlv)
    parse_credentials                 auth/hap_pairing.py (parse_credentials, the four-part form only)
    FrameCodec                        protocols/companion/connection.py (send, data_received) and support/chacha20.py (the 12 byte
                                      counter nonce)
    CompanionClient._pair_verify      protocols/companion/auth.py (CompanionPairVerifyProcedure) and auth/hap_srp.py (initialize,
                                      verify1, verify2, hkdf_expand); the keys are the ones protocols/companion/protocol.py derives
    CompanionClient._call and friends protocols/companion/protocol.py (exchange_opack, the XID, the reply by XID)
    the commands                      protocols/companion/api.py (system_info, _session_start, _tv_rc_session_start,
                                      fetch_attention_state, hid_command, app_list, launch_app) and protocols/companion/__init__.py
                                      (CompanionPower, CompanionApps)
"""
from __future__ import annotations

import asyncio
import binascii
import struct
import time
import types

# --- Constants -----------------------------------------------------------------------------------------------------------------

HEADER_LENGTH = 4
AUTH_TAG_LENGTH = 16
MAX_PAYLOAD = 1 << 20           # a frame longer than this is not an Apple TV talking (pyatv has no limit)

FRAME_NOOP, FRAME_PV_START, FRAME_PV_NEXT, FRAME_U_OPACK, FRAME_E_OPACK, FRAME_P_OPACK = 1, 5, 6, 7, 8, 9
OPACK_FRAMES = (FRAME_U_OPACK, FRAME_E_OPACK, FRAME_P_OPACK)

MESSAGE_EVENT, MESSAGE_REQUEST, MESSAGE_RESPONSE = 1, 2, 3

TLV_IDENTIFIER, TLV_PUBLIC_KEY, TLV_ENCRYPTED, TLV_SEQNO, TLV_ERROR, TLV_SIGNATURE = 0x01, 0x03, 0x05, 0x06, 0x07, 0x0A

CONNECT_SECONDS = 5.0           # opening the connection
REPLY_SECONDS = 5.0             # one reply (pyatv's DEFAULT_TIMEOUT)
LAUNCH_REPLY_SECONDS = 10.0     # the launch reply waits longer: a timeout after the launch frame cannot be retried, so it should be rare
RETRY_PAUSE_SECONDS = 3.0       # between an error reply to the launch and the one retry (as atv_bridge._launch)
WAKE_POLL_SECONDS = 0.5

STATE_ASLEEP = 1                # FetchAttentionState: 1 asleep, 2 screensaver, 3 awake, 4 idle (pyatv SystemStatus)
HID_WAKE = 13                   # pyatv HidCommand.Wake

# pyatv's default settings.info (settings.py): the stored pairing file carries only rp_id, so these are what pyatv sends
INFO_NAME = "pyatv"
INFO_MODEL = "iPhone10,6"
INFO_DEVICE_ID = "FF:70:79:61:74:76"


# --- Exceptions ----------------------------------------------------------------------------------------------------------------

class CompanionFallback(Exception):
    """Nothing that can start a film has been sent: the caller may start again with pyatv. `stage` is a fixed word."""

    def __init__(self, stage: str):
        super().__init__(stage)
        self.stage = stage


class LaunchRefused(Exception):
    """The Apple TV answered the launch with an error twice: it answered, nothing was launched."""


class LaunchUnconfirmed(Exception):
    """The launch frame is out and no answer came (reason "timeout") or the connection dropped (reason "lost").
    The film may have started. Never retried, never a fallback."""

    def __init__(self, reason: str):
        super().__init__(reason)
        self.reason = reason


class _Failed(Exception):
    """Internal: one exchange failed. The public methods turn these into the exceptions above."""


class _Timeout(_Failed):
    pass


class _Lost(_Failed):
    pass


class _ErrorReply(_Failed):
    pass


# --- OPACK (support/opack.py) --------------------------------------------------------------------------------------------------

def _is_uuid(data) -> bool:
    return type(data).__name__ == "UUID" and hasattr(data, "bytes")


def pack(data: object) -> bytes:
    """OPACK bytes of a Python value, with pyatv's back-references: a value whose bytes were packed before is a UID."""
    return _pack(data, [])


def _pack(data, object_list):
    packed = None
    if data is None:
        packed = b"\x04"
    elif isinstance(data, bool):
        packed = bytes([1 if data else 2])
    elif _is_uuid(data):
        packed = b"\x05" + data.bytes
    elif isinstance(data, int):
        if data < 0:
            raise ValueError("negative integer")
        if data < 0x28:
            packed = bytes([data + 8])
        elif data <= 0xFF:
            packed = b"\x30" + data.to_bytes(1, "little")
        elif data <= 0xFFFF:
            packed = b"\x31" + data.to_bytes(2, "little")
        elif data <= 0xFFFFFFFF:
            packed = b"\x32" + data.to_bytes(4, "little")
        elif data <= 0xFFFFFFFFFFFFFFFF:
            packed = b"\x33" + data.to_bytes(8, "little")
        else:
            raise ValueError("integer too large")
    elif isinstance(data, float):
        packed = b"\x36" + struct.pack("<d", data)
    elif isinstance(data, str):
        enc = data.encode("utf-8")
        if len(enc) <= 0x20:
            packed = bytes([0x40 + len(enc)]) + enc
        elif len(enc) <= 0xFF:
            packed = b"\x61" + len(enc).to_bytes(1, "little") + enc
        elif len(enc) <= 0xFFFF:
            packed = b"\x62" + len(enc).to_bytes(2, "little") + enc
        elif len(enc) <= 0xFFFFFF:
            packed = b"\x63" + len(enc).to_bytes(3, "little") + enc
        elif len(enc) <= 0xFFFFFFFF:
            packed = b"\x64" + len(enc).to_bytes(4, "little") + enc
        else:
            raise ValueError("string too long")
    elif isinstance(data, bytes):
        if len(data) <= 0x20:
            packed = bytes([0x70 + len(data)]) + data
        elif len(data) <= 0xFF:
            packed = b"\x91" + len(data).to_bytes(1, "little") + data
        elif len(data) <= 0xFFFF:
            packed = b"\x92" + len(data).to_bytes(2, "little") + data
        elif len(data) <= 0xFFFFFFFF:
            packed = b"\x93" + len(data).to_bytes(4, "little") + data
        else:
            raise ValueError("bytes too long")
    elif isinstance(data, list):
        packed = bytes([0xD0 + min(len(data), 0xF)]) + b"".join(_pack(x, object_list) for x in data)
        if len(data) >= 0xF:
            packed += b"\x03"
    elif isinstance(data, dict):
        packed = bytes([0xE0 + min(len(data), 0xF)]) + b"".join(_pack(k, object_list) + _pack(v, object_list) for k, v in data.items())
        if len(data) >= 0xF:
            packed += b"\x03"
    else:
        raise TypeError("unsupported type")

    if packed in object_list:
        index = object_list.index(packed)
        if index < 0x21:
            packed = bytes([0xA0 + index])
        elif index <= 0xFF:
            packed = b"\xC1" + index.to_bytes(1, "little")
        elif index <= 0xFFFF:
            packed = b"\xC2" + index.to_bytes(2, "little")
        elif index <= 0xFFFFFFFF:
            packed = b"\xC3" + index.to_bytes(4, "little")
        else:
            packed = b"\xC4" + index.to_bytes(8, "little")
    elif len(packed) > 1:
        object_list.append(packed)
    return packed


def unpack(data: bytes):
    """(value, the bytes left over). Raises ValueError for anything that is not valid OPACK."""
    try:
        value, pos = _unpack(data, 0, [])
    except (IndexError, struct.error, UnicodeDecodeError, TypeError, RecursionError) as e:
        raise ValueError("bad OPACK") from e
    return value, data[pos:]


def _take(data, pos, length):
    chunk = data[pos:pos + length]
    if len(chunk) < length:
        raise ValueError("truncated OPACK")
    return chunk


def _unpack(data, pos, object_list):
    tag = data[pos]
    pos += 1
    add = True
    if tag == 0x01:
        value, add = True, False
    elif tag == 0x02:
        value, add = False, False
    elif tag == 0x04:
        value, add = None, False
    elif tag == 0x05:
        import uuid
        value, pos = uuid.UUID(bytes=bytes(_take(data, pos, 16))), pos + 16
    elif tag == 0x06:    # absolute time: pyatv only reads the integer
        value, pos = int.from_bytes(data[pos:pos + 8], "little"), pos + 8
    elif 0x08 <= tag <= 0x2F:
        value, add = tag - 8, False
    elif tag == 0x35:
        value, pos = struct.unpack("<f", _take(data, pos, 4))[0], pos + 4
    elif tag == 0x36:
        value, pos = struct.unpack("<d", _take(data, pos, 8))[0], pos + 8
    elif tag & 0xF0 == 0x30:
        size = 2 ** (tag & 0xF)
        value, pos = int.from_bytes(_take(data, pos, size), "little"), pos + size
    elif 0x40 <= tag <= 0x60:
        length = tag - 0x40
        value, pos = bytes(_take(data, pos, length)).decode("utf-8"), pos + length
    elif 0x60 < tag <= 0x64:
        size = tag & 0xF
        length = int.from_bytes(_take(data, pos, size), "little")
        pos += size
        value, pos = bytes(_take(data, pos, length)).decode("utf-8"), pos + length
    elif 0x70 <= tag <= 0x90:
        length = tag - 0x70
        value, pos = bytes(_take(data, pos, length)), pos + length
    elif 0x91 <= tag <= 0x94:
        size = 1 << ((tag & 0xF) - 1)
        length = int.from_bytes(_take(data, pos, size), "little")
        pos += size
        value, pos = bytes(_take(data, pos, length)), pos + length
    elif tag & 0xF0 == 0xD0:
        count, value, add = tag & 0xF, [], False
        if count == 0xF:
            while data[pos] != 0x03:
                item, pos = _unpack(data, pos, object_list)
                value.append(item)
            pos += 1
        else:
            for _ in range(count):
                item, pos = _unpack(data, pos, object_list)
                value.append(item)
    elif tag & 0xE0 == 0xE0:
        count, value, add = tag & 0xF, {}, False
        if count == 0xF:
            while data[pos] != 0x03:
                key, pos = _unpack(data, pos, object_list)
                item, pos = _unpack(data, pos, object_list)
                value[key] = item
            pos += 1
        else:
            for _ in range(count):
                key, pos = _unpack(data, pos, object_list)
                item, pos = _unpack(data, pos, object_list)
                value[key] = item
    elif 0xA0 <= tag <= 0xC0:
        value, add = object_list[tag - 0xA0], False
        return value, pos
    elif 0xC1 <= tag <= 0xC4:
        size = tag - 0xC0
        index = int.from_bytes(_take(data, pos, size), "little")
        return object_list[index], pos + size
    else:
        raise ValueError("unknown OPACK tag")
    if add and value not in object_list:
        object_list.append(value)
    return value, pos


# --- TLV8 (auth/hap_tlv8.py) -----------------------------------------------------------------------------------------------------

def tlv_read(data: bytes) -> dict:
    """TLV8 bytes to {tag: value}. A value over 255 bytes arrives as several chunks of one tag and is joined."""
    out, pos = {}, 0
    while pos < len(data):
        if pos + 2 > len(data):
            raise ValueError("truncated TLV")
        tag, length = data[pos], data[pos + 1]
        value = data[pos + 2:pos + 2 + length]
        if len(value) < length:
            raise ValueError("truncated TLV")
        out[tag] = out[tag] + value if tag in out else value
        pos += 2 + length
    return out


def tlv_write(items: dict) -> bytes:
    """{tag: bytes} to TLV8 bytes, in the dict's order; a value over 255 bytes is split; an empty value writes nothing (as pyatv)."""
    out = b""
    for key, value in items.items():
        pos = 0
        while pos < len(value):
            chunk = value[pos:pos + 255]
            out += bytes([int(key), len(chunk)]) + chunk
            pos += len(chunk)
    return out


# --- Credentials (auth/hap_pairing.py) -----------------------------------------------------------------------------------------

Credentials = types.SimpleNamespace   # ltpk, ltsk, atv_id, client_id: bytes


def parse_credentials(text) -> Credentials:
    """The pairing file's Companion credentials string `ltpk:ltsk:atv_id:client_id` (four hex parts). Anything else, and any key
    that is not 32 bytes, raises CompanionFallback("credentials") with no part of the text in it."""
    try:
        parts = text.split(":")
        if len(parts) != 4:
            raise ValueError
        ltpk, ltsk, atv_id, client_id = (binascii.unhexlify(p) for p in parts)
        if len(ltpk) != 32 or len(ltsk) != 32 or not atv_id or not client_id:
            raise ValueError
    except (ValueError, AttributeError, binascii.Error):
        raise CompanionFallback("credentials") from None
    return Credentials(ltpk=ltpk, ltsk=ltsk, atv_id=atv_id, client_id=client_id)


# --- The crypto, loaded when needed (so the parts above import and test without `cryptography`) --------------------------------

_CRYPTO = None


def load_crypto():
    """Import the five things of `cryptography` that pair-verify and the session use; cached. ImportError if it is not installed."""
    global _CRYPTO
    if _CRYPTO is None:
        from cryptography.exceptions import InvalidSignature, InvalidTag
        from cryptography.hazmat.primitives import hashes, serialization
        from cryptography.hazmat.primitives.asymmetric.ed25519 import Ed25519PrivateKey, Ed25519PublicKey
        from cryptography.hazmat.primitives.asymmetric.x25519 import X25519PrivateKey, X25519PublicKey
        from cryptography.hazmat.primitives.ciphers.aead import ChaCha20Poly1305
        from cryptography.hazmat.primitives.kdf.hkdf import HKDF
        _CRYPTO = types.SimpleNamespace(
            InvalidSignature=InvalidSignature, InvalidTag=InvalidTag, hashes=hashes, serialization=serialization,
            Ed25519PrivateKey=Ed25519PrivateKey, Ed25519PublicKey=Ed25519PublicKey,
            X25519PrivateKey=X25519PrivateKey, X25519PublicKey=X25519PublicKey, ChaCha20Poly1305=ChaCha20Poly1305, HKDF=HKDF)
    return _CRYPTO


def hkdf_expand(salt: str, info: str, shared_secret: bytes) -> bytes:
    """auth/hap_srp.py hkdf_expand: 32 bytes, HKDF with SHA-512."""
    c = load_crypto()
    return c.HKDF(algorithm=c.hashes.SHA512(), length=32, salt=salt.encode(), info=info.encode()).derive(shared_secret)


def _raw_public(c, key) -> bytes:
    return key.public_key().public_bytes(encoding=c.serialization.Encoding.Raw, format=c.serialization.PublicFormat.Raw)


# --- Frames (protocols/companion/connection.py) --------------------------------------------------------------------------------

class FrameCodec:
    """Companion frames: one byte of type, three bytes (big endian) of length, the payload. After enable(), every payload that is not
    empty is ChaCha20-Poly1305 sealed (length + 16, the header is the AAD, the nonce is the frame count as 12 bytes little endian,
    one count for each direction)."""

    def __init__(self):
        self._out = None
        self._in = None
        self._out_count = 0
        self._in_count = 0
        self._buffer = b""

    @property
    def encrypted(self) -> bool:
        return self._out is not None

    def enable(self, out_key: bytes, in_key: bytes) -> None:
        c = load_crypto()
        self._out, self._in = c.ChaCha20Poly1305(out_key), c.ChaCha20Poly1305(in_key)
        self._out_count = self._in_count = 0

    def encode(self, frame_type: int, payload: bytes) -> bytes:
        length = len(payload) + (AUTH_TAG_LENGTH if self._out is not None and payload else 0)
        header = bytes([frame_type]) + length.to_bytes(3, "big")
        if self._out is not None and payload:
            payload = self._out.encrypt(self._out_count.to_bytes(12, "little"), payload, header)
            self._out_count += 1
        return header + payload

    def feed(self, data: bytes) -> list:
        """Bytes in from the connection, [(frame type, payload)] out for every whole frame so far. Raises ValueError when a frame
        is too long or does not open (the session is broken then)."""
        self._buffer += data
        frames = []
        while len(self._buffer) >= HEADER_LENGTH:
            length = int.from_bytes(self._buffer[1:HEADER_LENGTH], "big")
            if length > MAX_PAYLOAD:
                raise ValueError("frame too long")
            if len(self._buffer) < HEADER_LENGTH + length:
                break
            header = self._buffer[:HEADER_LENGTH]
            payload = self._buffer[HEADER_LENGTH:HEADER_LENGTH + length]
            self._buffer = self._buffer[HEADER_LENGTH + length:]
            if self._in is not None and payload:
                nonce = self._in_count.to_bytes(12, "little")
                self._in_count += 1
                try:
                    payload = self._in.decrypt(nonce, payload, header)
                except load_crypto().InvalidTag:
                    raise ValueError("frame does not open") from None
            frames.append((header[0], payload))
        return frames


# --- The client ----------------------------------------------------------------------------------------------------------------

class CompanionClient:
    """One Companion connection to one Apple TV.

    CompanionClient(address, port, credentials, rp_id=None, entropy=os.urandom): `credentials` is the pairing file's string, `rp_id`
    the one stored with it (or None: a random one, as pyatv does). `entropy(n)` gives n random bytes; tests pass a scripted one.
    Call connect(), then the commands, then aclose(). launch_written is True from the moment the launch frame goes to the socket.
    timings holds the seconds of each step of connect() (tcp, verify, systemInfo, touch, sessionStart, tvrc, text, session).
    """

    def __init__(self, address: str, port: int, credentials: str, rp_id: str | None = None, entropy=None):
        if entropy is None:
            import os
            entropy = os.urandom
        self._address, self._port = address, port
        self._creds = parse_credentials(credentials)
        self._entropy = entropy
        self._rp_id = rp_id or entropy(6).hex()
        self._xid = int.from_bytes(entropy(2), "big")
        self._sid = int.from_bytes(entropy(4), "big")      # ours; after _sessionStart it holds (the Apple TV's << 32) | ours
        self._codec = FrameCodec()
        self._reader = self._writer = None
        self._queue: list = []
        self.launch_written = False
        self.timings: dict = {}          # seconds of the steps of connect() (numbers only)

    # -- plumbing --

    async def _next_frame(self):
        while not self._queue:
            chunk = await self._reader.read(65536)
            if not chunk:
                raise _Lost("closed")
            try:
                self._queue.extend(self._codec.feed(chunk))
            except ValueError:
                raise _Lost("frame") from None
        return self._queue.pop(0)

    async def _write(self, frame: bytes) -> None:
        self._writer.write(frame)
        await self._writer.drain()

    def _opack_frame(self, frame_type: int, data: dict) -> bytes:
        """The frame for `data` with the next XID added at the end (pyatv's send_opack)."""
        data["_x"] = self._xid
        self._xid += 1
        return self._codec.encode(frame_type, pack(data))

    async def _auth_exchange(self, frame_type: int, data: dict) -> dict:
        """Send an auth frame and wait for the PV_Next frame that answers it (pyatv's exchange_auth)."""
        frame = self._opack_frame(frame_type, data)

        async def exchange():
            await self._write(frame)
            while True:
                kind, payload = await self._next_frame()
                if kind != FRAME_PV_NEXT:
                    continue
                try:
                    reply, _ = unpack(payload)
                except ValueError:
                    continue
                if isinstance(reply, dict):
                    return reply
        try:
            reply = await asyncio.wait_for(exchange(), REPLY_SECONDS)
        except asyncio.TimeoutError:
            raise _Timeout from None
        except (OSError, EOFError):
            raise _Lost from None
        if "_em" in reply:
            raise _ErrorReply
        return reply

    async def _call(self, identifier: str, content: dict, timeout: float | None = None, launch: bool = False) -> dict:
        """One request and its reply (pyatv's exchange_opack). The reply is the frame whose _x is ours; events are skipped.
        `launch` marks the launch frame: launch_written turns True just before the bytes go to the socket."""
        if self._writer is None or self._writer.is_closing():
            raise CompanionFallback("closed")
        request = {"_i": identifier, "_t": MESSAGE_REQUEST, "_c": content}
        frame = self._opack_frame(FRAME_E_OPACK, request)
        xid = request["_x"]

        async def exchange():
            await self._write(frame)
            while True:
                kind, payload = await self._next_frame()
                if kind not in OPACK_FRAMES:
                    continue
                try:
                    reply, _ = unpack(payload)
                except ValueError:
                    continue
                if isinstance(reply, dict) and reply.get("_t") != MESSAGE_EVENT and reply.get("_x") == xid:
                    return reply
        if launch:
            self.launch_written = True
        try:
            reply = await asyncio.wait_for(exchange(), REPLY_SECONDS if timeout is None else timeout)
        except asyncio.TimeoutError:
            raise _Timeout from None
        except (OSError, EOFError):
            raise _Lost from None
        if "_em" in reply:
            raise _ErrorReply
        return reply

    async def _step(self, name: str, identifier: str, content: dict, forgive_error: bool = False):
        """One request of connect(), its seconds kept in `timings`. An error reply is passed over when `forgive_error` (as pyatv
        does for TVRCSessionStart); a timeout or a lost connection is not."""
        start = time.monotonic()
        try:
            return await self._call(identifier, content)
        except _ErrorReply:
            if not forgive_error:
                raise
            return {}
        finally:
            self.timings[name] = time.monotonic() - start

    async def _send_event(self, identifier: str, content: dict) -> None:
        """An event frame (_t 1): no reply is awaited (pyatv's _send_event)."""
        try:
            await self._write(self._opack_frame(FRAME_E_OPACK, {"_i": identifier, "_t": MESSAGE_EVENT, "_c": content}))
        except OSError:
            raise _Lost from None

    # -- the steps before anything can start a film --

    async def connect(self) -> None:
        """Open the connection, pair-verify, introduce ourselves and open the sessions. CompanionFallback(stage) on any failure."""
        clock = time.monotonic
        start = clock()
        try:
            self._reader, self._writer = await asyncio.wait_for(asyncio.open_connection(self._address, self._port), CONNECT_SECONDS)
        except (asyncio.TimeoutError, OSError):
            raise CompanionFallback("tcp") from None
        self.timings["tcp"] = clock() - start
        mark = clock()
        try:
            await self._pair_verify()
        except CompanionFallback:
            raise
        except (_Failed, KeyError, ValueError, ImportError):
            raise CompanionFallback("verify") from None
        self.timings["verify"] = clock() - mark
        mark = clock()
        # The same requests, in the same order, as pyatv's CompanionAPI.connect() sends up to the sleep state (api.py): a sleeping
        # Apple TV took 2.5 s to answer FetchAttentionState after a shorter introduction (measured 2026-12-12), pyatv's whole connect 0.4 s.
        try:
            await self._step("systemInfo", "_systemInfo", {
                "_bf": 0, "_cf": 512, "_clFl": 128, "_i": self._rp_id, "_idsID": self._creds.client_id, "_pubID": INFO_DEVICE_ID,
                "_sf": 256, "_sv": "170.18", "model": INFO_MODEL, "name": INFO_NAME})
            await self._step("touch", "_touchStart", {"_height": 1000.0, "_tFl": 0, "_width": 1000.0}, forgive_error=True)
            reply = await self._step("sessionStart", "_sessionStart", {"_srvT": "com.apple.tvremoteservices", "_sid": self._sid})
            remote = reply.get("_c", {}).get("_sid") if isinstance(reply.get("_c"), dict) else None
            if type(remote) is not int:
                raise CompanionFallback("session")
            self._sid = (remote << 32) | self._sid
            # without this session tvOS does not answer FetchAttentionState; pyatv ignores a failure here
            await self._step("tvrc", "TVRCSessionStart", {"ProtocolVersionKey": "1.2"}, forgive_error=True)
            await self._step("text", "_tiStart", {}, forgive_error=True)
            await self._send_event("_interest", {"_regEvents": ["_iMC"]})
        except _Failed:
            raise CompanionFallback("session") from None
        self.timings["session"] = clock() - mark

    async def _pair_verify(self) -> None:
        """HAP pair-verify with the stored credentials, then the session keys (auth.py CompanionPairVerifyProcedure, hap_srp.py)."""
        c, creds = load_crypto(), self._creds
        private = c.X25519PrivateKey.from_private_bytes(self._entropy(32))
        public = _raw_public(c, private)
        reply = await self._auth_exchange(FRAME_PV_START, {
            "_pd": tlv_write({TLV_SEQNO: b"\x01", TLV_PUBLIC_KEY: public}), "_auTy": 4})
        tlv = self._pairing_data(reply)
        server_public, encrypted = tlv[TLV_PUBLIC_KEY], tlv[TLV_ENCRYPTED]
        shared = private.exchange(c.X25519PublicKey.from_public_bytes(server_public))
        sealed = c.ChaCha20Poly1305(hkdf_expand("Pair-Verify-Encrypt-Salt", "Pair-Verify-Encrypt-Info", shared))
        try:
            opened = tlv_read(sealed.decrypt(b"\x00\x00\x00\x00PV-Msg02", encrypted, None))
        except c.InvalidTag:
            raise CompanionFallback("verify") from None
        identifier, signature = opened[TLV_IDENTIFIER], opened[TLV_SIGNATURE]
        if identifier != creds.atv_id:
            raise CompanionFallback("verify")
        try:
            c.Ed25519PublicKey.from_public_bytes(creds.ltpk).verify(bytes(signature), server_public + bytes(identifier) + public)
        except c.InvalidSignature:
            raise CompanionFallback("verify") from None
        signed = c.Ed25519PrivateKey.from_private_bytes(creds.ltsk).sign(public + creds.client_id + server_public)
        message3 = sealed.encrypt(b"\x00\x00\x00\x00PV-Msg03", tlv_write({TLV_IDENTIFIER: creds.client_id, TLV_SIGNATURE: signed}), None)
        reply = await self._auth_exchange(FRAME_PV_NEXT, {"_pd": tlv_write({TLV_SEQNO: b"\x03", TLV_ENCRYPTED: message3})})
        if isinstance(reply.get("_pd"), bytes) and TLV_ERROR in tlv_read(reply["_pd"]):
            raise CompanionFallback("verify")
        self._codec.enable(hkdf_expand("", "ClientEncrypt-main", shared), hkdf_expand("", "ServerEncrypt-main", shared))

    @staticmethod
    def _pairing_data(reply: dict) -> dict:
        data = reply.get("_pd")
        if not data or not isinstance(data, bytes):
            raise CompanionFallback("verify")
        tlv = tlv_read(data)
        if TLV_ERROR in tlv:
            raise CompanionFallback("verify")
        return tlv

    async def attention_state(self):
        """The sleep state as FetchAttentionState gives it (1 asleep, 2 screensaver, 3 awake, 4 idle), or None when the Apple TV
        will not say (pyatv treats that as unknown too, and does not wake it)."""
        try:
            reply = await self._call("FetchAttentionState", {})
        except _ErrorReply:
            return None
        except _Failed:
            raise CompanionFallback("state") from None
        content = reply.get("_c")
        state = content.get("state") if isinstance(content, dict) else None
        return state if type(state) is int else None

    async def app_ids(self) -> set:
        """The bundle ids of the apps the Apple TV can launch. An answer that is not a non-empty map is CompanionFallback("apps")."""
        try:
            reply = await self._call("FetchLaunchableApplicationsEvent", {})
        except _Failed:
            raise CompanionFallback("apps") from None
        content = reply.get("_c")
        if not isinstance(content, dict) or not content:
            raise CompanionFallback("apps")
        return {k for k in content if isinstance(k, str)}

    # -- wake and launch --

    async def wake(self) -> None:
        """The HID wake button, released (pyatv hid_command(False, Wake))."""
        try:
            await self._call("_hidC", {"_hBtS": 2, "_hidC": HID_WAKE})
        except _Failed:
            raise CompanionFallback("wake") from None

    async def wait_awake(self, seconds: float, interval: float = WAKE_POLL_SECONDS) -> bool:
        """Ask for the sleep state until it is not 'asleep' or `seconds` pass. True when the Apple TV is up."""
        loop = asyncio.get_running_loop()
        until = loop.time() + seconds
        while True:
            if await self.attention_state() != STATE_ASLEEP:
                return True
            if loop.time() >= until:
                return False
            await asyncio.sleep(interval)

    async def launch(self, link: str, retry_pause: float = RETRY_PAUSE_SECONDS) -> None:
        """Send the link (_launchApp with _urlS). An error reply is retried once after `retry_pause`; a second one is LaunchRefused.
        After the first frame there is no CompanionFallback any more: a timeout or a lost connection is LaunchUnconfirmed."""
        try:
            for attempt in (1, 2):
                try:
                    await self._call("_launchApp", {"_urlS": link}, LAUNCH_REPLY_SECONDS, launch=True)
                    return
                except _ErrorReply:
                    if attempt == 2:
                        raise LaunchRefused from None
                    await asyncio.sleep(retry_pause)
                except _Timeout:
                    raise LaunchUnconfirmed("timeout") from None
                except _Lost:
                    raise LaunchUnconfirmed("lost") from None
        except CompanionFallback:
            if self.launch_written:
                raise LaunchUnconfirmed("lost") from None
            raise

    async def aclose(self) -> None:
        """Say goodbye (_sessionStop, _touchStop, _tiStop, as pyatv's disconnect; no reply awaited) and close. Never raises."""
        writer, self._writer = self._writer, None
        if writer is None:
            return
        try:
            if not writer.is_closing() and self._codec.encrypted:
                for identifier, content in (("_sessionStop", {"_srvT": "com.apple.tvremoteservices", "_sid": self._sid}),
                                            ("_touchStop", {"_i": 1}), ("_tiStop", {})):
                    writer.write(self._opack_frame(FRAME_E_OPACK, {"_i": identifier, "_t": MESSAGE_REQUEST, "_c": content}))
            writer.close()
            await asyncio.wait_for(writer.wait_closed(), 2)
        except Exception:  # noqa: BLE001 - closing must not turn a good play into an error
            pass
