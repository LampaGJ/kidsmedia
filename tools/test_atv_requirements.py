"""The Apple TV helper's pinned packages (issue #105). Run: python3 -I tools/test_atv_requirements.py

Offline: it only reads tools/atv-requirements.txt. It guards the one pin that broke pairing on the real box:
pyatv 0.18.0 calls srptools.SRPClientSession(context, private) with the second value positional, and srptools 2.0
made it keyword-only, so pairing failed with "SRPClientSession.__init__() takes 2 positional arguments but 3 were given".
"""
import os
import re
import unittest

HERE = os.path.dirname(os.path.abspath(__file__))
REQ = os.path.join(HERE, "atv-requirements.txt")


def pins():
    out = {}
    for line in open(REQ, encoding="utf-8"):
        line = line.strip()
        if not line or line.startswith("#"):
            continue
        m = re.fullmatch(r"([A-Za-z0-9_.\-]+)==([0-9][0-9A-Za-z.\-+]*)", line)
        out[m.group(1).lower()] = m.group(2) if m else None
    return out


class AtvRequirements(unittest.TestCase):
    def test_every_line_is_an_exact_pin(self):
        bad = [name for name, version in pins().items() if version is None]
        self.assertEqual(bad, [], "every package is pinned with == so the box builds the same venv each time")

    def test_srptools_stays_below_2(self):
        v = pins().get("srptools")
        self.assertIsNotNone(v, "srptools is pinned")
        self.assertEqual(v.split(".")[0], "1", "srptools 2.x breaks pyatv 0.18.0 pairing (private became keyword-only)")

    def test_pyatv_is_pinned(self):
        self.assertEqual(pins().get("pyatv"), "0.18.0")


if __name__ == "__main__":
    unittest.main()
