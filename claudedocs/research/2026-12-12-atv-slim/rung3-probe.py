import sys, time, types, os
SP = "/opt/kidsmedia-atv/venv/lib/python3.13/site-packages"
mode = sys.argv[1]
t0 = time.monotonic()
def stub(name, path):
    m = types.ModuleType(name); m.__path__ = [path]; sys.modules[name] = m
if mode != "full":
    stub("pyatv", SP + "/pyatv")
    stub("pyatv.protocols", SP + "/pyatv/protocols")
marks = []
def mark(label):
    marks.append((label, round(time.monotonic() - t0, 2)))
if mode == "full":
    import pyatv
    mark("import pyatv")
else:
    import pyatv.const, pyatv.exceptions; mark("const+exceptions")
    import pyatv.interface; mark("interface")
    import pyatv.core; mark("core")
    import pyatv.protocols.companion; mark("protocols.companion")
    import pyatv.core.facade; mark("core.facade")
    import pyatv.storage.file_storage; mark("storage.file_storage")
    import pyatv.conf; mark("conf")
heavy = [m for m in ("aiohttp", "pydantic", "pydantic_core", "zeroconf", "google.protobuf", "requests", "urllib3", "miniaudio", "cryptography", "asyncio", "srptools", "chacha20poly1305_reuseable", "tinytag", "pyatv.protocols.airplay", "pyatv.protocols.mrp", "pyatv.protocols.raop", "pyatv.protocols.dmap") if m in sys.modules]
print(mode, "marks", marks, "modules", len(sys.modules), "heavy", heavy, flush=True)
