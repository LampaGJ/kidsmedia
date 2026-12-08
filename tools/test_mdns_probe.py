#!/usr/bin/env python3
"""Tests for rootfs/usr/local/bin/mdns-probe. Run: python3 -I tools/test_mdns_probe.py

@pocTriage: committed unittest for the mDNS probe used by the watchdog; the
responder is a fake on 127.0.0.1 (no multicast, no network), so this checks the
packet building and parsing and the exit codes, not avahi itself.
"""
import importlib.machinery
import importlib.util
import os
import socket
import struct
import threading
import unittest

HERE = os.path.dirname(os.path.abspath(__file__))
PATH = os.path.join(HERE, "..", "rootfs", "usr", "local", "bin", "mdns-probe")
loader = importlib.machinery.SourceFileLoader("mdns_probe", PATH)
spec = importlib.util.spec_from_loader("mdns_probe", loader)
P = importlib.util.module_from_spec(spec)
loader.exec_module(P)


def answer(query: bytes, name: str, addrs, compress=True, extra_unrelated=False) -> bytes:
    """A reply to `query` (id echoed) holding one A record per address."""
    qid = struct.unpack("!H", query[:2])[0]
    records = b""
    if extra_unrelated:  # an A record for another name must be ignored
        other = b"\x05other\x05local\x00"
        records += other + struct.pack("!HHIH", 1, 0x8001, 120, 4) + socket.inet_aton("9.9.9.9")
    for a in addrs:
        owner = b"\xc0\x0c" if compress else query[12:query.index(b"\x00", 12) + 1]
        records += owner + struct.pack("!HHIH", 1, 0x8001, 120, 4) + socket.inet_aton(a)
    count = len(addrs) + (1 if extra_unrelated else 0)
    return struct.pack("!HHHHHH", qid, 0x8400, 1, count, 0, 0) + query[12:] + records


class FakeResponder:
    def __init__(self, name, addrs, **kw):
        self.sock = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
        self.sock.bind(("127.0.0.1", 0))
        self.sock.settimeout(3)
        self.port = self.sock.getsockname()[1]
        self.args = (name, addrs, kw)
        self.queries = []
        self.thread = threading.Thread(target=self.run, daemon=True)
        self.thread.start()

    def run(self):
        try:
            data, peer = self.sock.recvfrom(9000)
        except OSError:
            return
        self.queries.append(data)
        name, addrs, kw = self.args
        self.sock.sendto(answer(data, name, addrs, **kw), peer)

    def close(self):
        self.sock.close()


class ProbeTests(unittest.TestCase):
    def run_probe(self, addrs, expected="192.168.68.54", **kw):
        r = FakeResponder("kidsmedia.local", addrs, **kw)
        self.addCleanup(r.close)
        code, seen = P.probe("kidsmedia.local", expected, "127.0.0.1", timeout=1.0, dest=("127.0.0.1", r.port))
        return code, seen, r

    def test_query_packet_is_a_standard_a_question_for_the_name(self):
        q = P.build_query("kidsmedia.local", 0x1234)
        self.assertEqual(q[:12], struct.pack("!HHHHHH", 0x1234, 0, 1, 0, 0, 0))
        self.assertEqual(q[12:], b"\x09kidsmedia\x05local\x00" + struct.pack("!HH", 1, 1))

    def test_matching_answer_is_exit_0(self):
        code, seen, r = self.run_probe(["192.168.68.54"])
        self.assertEqual((code, seen), (0, ["192.168.68.54"]))
        self.assertEqual(len(r.queries), 1)

    def test_stale_address_is_exit_1_and_reports_what_it_heard(self):
        code, seen, _ = self.run_probe(["10.42.0.1"], expected="192.168.68.54")
        self.assertEqual((code, seen), (1, ["10.42.0.1"]))

    def test_one_matching_address_among_several_is_enough(self):
        code, _, _ = self.run_probe(["10.42.0.1", "192.168.68.54"])
        self.assertEqual(code, 0)

    def test_uncompressed_names_and_unrelated_records(self):
        code, seen, _ = self.run_probe(["192.168.68.54"], compress=False, extra_unrelated=True)
        self.assertEqual((code, seen), (0, ["192.168.68.54"]))

    def test_no_answer_is_exit_2(self):
        silent = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
        silent.bind(("127.0.0.1", 0))
        self.addCleanup(silent.close)
        code, seen = P.probe("kidsmedia.local", "192.168.68.54", "127.0.0.1", timeout=0.4,
                             dest=("127.0.0.1", silent.getsockname()[1]))
        self.assertEqual((code, seen), (2, []))

    def test_garbage_and_truncated_replies_are_ignored(self):
        for junk in (b"", b"\x00" * 5, b"\x00" * 12 + b"\xff", b"\xc0\x0c" * 8):
            try:
                self.assertEqual(P.parse_a_records(junk, "kidsmedia.local"), [])
            except ValueError:
                pass  # the probe loop catches ValueError and keeps listening

    def test_a_pointer_loop_is_rejected(self):
        loop = struct.pack("!HHHHHH", 1, 0x8400, 0, 1, 0, 0) + b"\xc0\x0c" + struct.pack("!HHIH", 1, 1, 1, 4) + b"\x01\x02\x03\x04"
        with self.assertRaises(ValueError):
            P.parse_a_records(loop, "kidsmedia.local")

    def test_name_match_is_case_insensitive(self):
        q = P.build_query("KidsMedia.LOCAL", 7)
        self.assertEqual(P.parse_a_records(answer(q, "x", ["1.2.3.4"], compress=False), "kidsmedia.local"), ["1.2.3.4"])


if __name__ == "__main__":
    unittest.main(verbosity=1)
