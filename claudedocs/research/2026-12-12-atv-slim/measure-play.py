"""Rung 3 of #106, run ON THE BOX: time a play from process start to the launch, with the launch stubbed.

  python -I measure-play.py before|after

before = the bridge of commit ad93b48 (old_atv_bridge.py), after = the bridge of this change (atv_bridge.py), both ending the
way the script does (before: sys.exit; after: flush and os._exit).

The Apple TV is a fake on 127.0.0.1: a UDP responder with canned mDNS records, the pairing file is a made-up one with a fake
credential, and pyatv.connect is replaced by a stub whose launch_app only records the time. Nothing leaves the box.
Prints one JSON line."""
import asyncio, json, os, socket, struct, sys, threading, time, types
T0 = time.monotonic()
sys.path.insert(0, "/srv/state/atv-slim-spike")
mode = sys.argv[1]
B = __import__("old_atv_bridge" if mode == "before" else "atv_bridge")
D = "/srv/state/atv-slim-spike"
ID, RTID, NAME, ADDR = "7E:B5:15:82:42:13", "9B27F3A6C410", "Projector Apple TV", "127.0.0.1"


def _name(n):
    return b"".join(bytes([len(x.encode())]) + x.encode() for x in n.split(".")) + b"\0"


def _rr(name, rtype, rdata):
    return _name(name) + struct.pack("!HHIH", rtype, 0x8001, 120, len(rdata)) + rdata


def _txt(p):
    return b"".join(bytes([len(kv)]) + kv for kv in (k.encode() + b"=" + v.encode() for k, v in p.items()))


def adv(stype, inst, port, props):
    full, host = inst + "." + stype, "Projector-Apple-TV.local"
    ans = _rr(stype, 12, _name(full))
    add = [_rr(full, 33, struct.pack("!3H", 0, 0, port) + _name(host)), _rr(full, 16, _txt(props)), _rr(host, 1, socket.inet_aton(ADDR))]
    return struct.pack("!6H", 0, 0x8400, 0, 1, 0, 3) + ans + b"".join(add)


PACKETS = {"_airplay._tcp.local": adv("_airplay._tcp.local", NAME, 7000, {"deviceid": ID, "model": "AppleTV11,1"}),
           "_companion-link._tcp.local": adv("_companion-link._tcp.local", NAME, 49153, {"rpmrtid": RTID, "rpmd": "AppleTV11,1", "rpfl": "0x36782"}),
           "_raop._tcp.local": adv("_raop._tcp.local", ID.replace(":", "") + "@" + NAME, 7000, {"am": "AppleTV11,1"})}
sock = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
sock.bind(("127.0.0.1", 0))
sock.settimeout(0.2)
PORT = sock.getsockname()[1]
os.environ["PYATV_UDNS_PORT"] = str(PORT)
B.MDNS_GROUP = ("224.0.0.251", PORT)
stop = threading.Event()


def respond():
    while not stop.is_set():
        try:
            data, who = sock.recvfrom(9000)
        except socket.timeout:
            continue
        asked, pos = set(), 12      # like a real Apple TV: answer only the service types the question message names
        for _ in range(struct.unpack("!H", data[4:6])[0]):
            labels = []
            while data[pos]:
                labels.append(data[pos + 1:pos + 1 + data[pos]].decode())
                pos += 1 + data[pos]
            asked.add(".".join(labels))
            pos += 1 + 4
        for stype, p in PACKETS.items():
            if stype in asked:
                sock.sendto(p, who)


threading.Thread(target=respond, daemon=True).start()
pairing = "%s/fake-play-%s.conf" % (D, mode)
with open(pairing, "w") as f:
    json.dump({"version": 1, "devices": [{"protocols": {"companion": {"identifier": RTID, "credentials": "FAKE-NOT-A-REAL-CREDENTIAL"}}}]}, f)

marks = {}


class FakeAtv:
    def __init__(self):
        self.apps = types.SimpleNamespace(app_list=self.app_list, launch_app=self.launch_app)
        self.power = types.SimpleNamespace(power_state="On")

    async def app_list(self):
        return [types.SimpleNamespace(identifier=B.INFUSE_BUNDLE_ID)]

    async def launch_app(self, link):
        marks["launch_at"] = round(time.monotonic() - T0, 2)
        marks["link_ok"] = link.startswith("infuse://x-callback-url/play?url=")

    def close(self):
        return set()


async def fake_connect(conf, loop, **kw):
    marks["connect_at"] = round(time.monotonic() - T0, 2)
    marks["connected_to"] = conf.name
    return FakeAtv()


def wrap(orig, label):
    def inner():
        t = time.monotonic()
        r = orig()
        marks["import_" + label + "_s"] = round(time.monotonic() - t, 2)
        r[0].connect = fake_connect
        return r
    return inner


B._load_pyatv = wrap(B._load_pyatv, "full")
if mode == "after":
    B._load_pyatv_lean = wrap(B._load_pyatv_lean, "lean")
    real = B.lean_lookup

    def timed(args):
        t = time.monotonic()
        r = real(args)
        marks["lookup_s"] = round(time.monotonic() - t, 2)
        return r
    B.lean_lookup = timed
out = B.run(["play", "--id", ID, "--address", ADDR, "--url", "http://192.168.68.54/media/Movies/Up/Up.mp4", "--position", "10", "--storage", pairing])
stop.set()
protocols = sorted({m.split(".")[2] for m in sys.modules if m.startswith("pyatv.protocols.")})
print(json.dumps({"mode": mode, "result": out, "marks": marks, "protocols_loaded": protocols, "modules": len(sys.modules)}))
if mode == "after":
    sys.stdout.flush()
    os._exit(0)
