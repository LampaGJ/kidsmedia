#!/usr/bin/env python3
"""Research probe for issue #108: what do the imports of a small Companion client cost on the Pi? Imports only, no device, no network.

A rewrite of the Companion client would need only these (pair-verify: X25519 key exchange, Ed25519 signatures, ChaCha20-Poly1305
frames, HKDF-SHA512). Each import is timed in a fresh interpreter (the way a new bridge process pays it), several times, with the
resident memory after it. "baseline" is the interpreter alone; "pyatv_companion_lean" is the bridge's current Companion-only import,
for comparison. Run on the Pi under the atv venv python: probe_crypto.py [repeats]
"""
import json
import os
import subprocess
import sys

CASES = {
    "baseline": "pass",
    "x25519": "import cryptography.hazmat.primitives.asymmetric.x25519",
    "ed25519": "import cryptography.hazmat.primitives.asymmetric.ed25519",
    "chacha20poly1305": "from cryptography.hazmat.primitives.ciphers.aead import ChaCha20Poly1305",
    "hkdf": "from cryptography.hazmat.primitives.kdf.hkdf import HKDF; from cryptography.hazmat.primitives import hashes",
    "all_four": ("import cryptography.hazmat.primitives.asymmetric.x25519, cryptography.hazmat.primitives.asymmetric.ed25519; "
                 "from cryptography.hazmat.primitives.ciphers.aead import ChaCha20Poly1305; "
                 "from cryptography.hazmat.primitives.kdf.hkdf import HKDF; from cryptography.hazmat.primitives import hashes"),
    "pyatv_companion_lean": "LEAN",
}
CHILD = r"""
import sys, time
t0 = time.monotonic()
{stmt}
took = time.monotonic() - t0
rss = int(next(l.split()[1] for l in open('/proc/self/status') if l.startswith('VmRSS:')))
print(round(took, 3), rss, len(sys.modules))
"""


def main() -> int:
    repeats = int(sys.argv[1]) if len(sys.argv) > 1 else 3
    here = os.path.dirname(os.path.abspath(__file__))
    for name, stmt in CASES.items():
        if stmt == "LEAN":
            stmt = "sys.path.insert(0, %r); import atv_bridge as B; B._load_pyatv_lean()" % here
        for i in range(repeats):
            out = subprocess.run([sys.executable, "-I", "-c", CHILD.format(stmt=stmt)], capture_output=True, text=True)
            if out.returncode != 0:
                row = {"case": name, "run": i + 1, "error": out.stderr.strip().splitlines()[-1][:120] if out.stderr else "?"}
            else:
                secs, rss, mods = out.stdout.split()
                row = {"case": name, "run": i + 1, "import_s": float(secs), "rss_kb": int(rss), "modules": int(mods)}
            print(json.dumps(row, sort_keys=True), flush=True)
    return 0


if __name__ == "__main__":
    code = main()
    sys.stdout.flush()
    os._exit(code)
