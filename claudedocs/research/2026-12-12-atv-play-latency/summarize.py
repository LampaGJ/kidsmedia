#!/usr/bin/env python3
"""Turn raw/probe-results.jsonl and raw/crypto-imports-and-warm-find.txt into the tables in README.md. Run: python3 -I summarize.py"""
import json
import os
import statistics

HERE = os.path.dirname(os.path.abspath(__file__))


def rows(path):
    with open(os.path.join(HERE, path), encoding="utf-8") as fh:
        for line in fh:
            line = line.strip()
            if line.startswith("{"):
                yield json.loads(line)


def main():
    print("| run | connection | import | find (lookup + scan) | connect | app list | total, start to end | note |")
    print("| --- | --- | --- | --- | --- | --- | --- | --- |")
    for r in rows("raw/probe-results.jsonl"):
        if r["mode"] != "cold":
            continue
        p, d = r["phases"], r["detail"]
        print("| %s | %s | %s | %.2f (%.2f + %.2f) | %s | %s | %s | stop after %s%s |" % (
            r["label"], r["connection_no"] or "none", p.get("import"), p["find"], d.get("lookup", 0), d.get("scan", 0),
            p.get("connect", "-"), p.get("apps", "-"), r["total_s"], r["stop"],
            ", waited %d s for a real play" % r["waited_for_real_play_s"] if r["waited_for_real_play_s"] else ""))
    print()
    print("| warm run | ready after | request to end of find | find (lookup + scan) | resident when ready (kB) | proportional (kB) |")
    print("| --- | --- | --- | --- | --- | --- |")
    for r in rows("raw/probe-results.jsonl"):
        if r["mode"] == "warm":
            print("| %s | %s s | %s s | %.2f (%.2f + %.2f) | %s | %s |" % (
                r["label"], r["ready_s"], r["request_s"], r["phases"]["find"], r["detail"]["lookup"], r["detail"]["scan"],
                r["rss_kb_when_ready"], r["mem_kb_when_ready"]["Pss"]))
    print()
    by = {}
    for r in rows("raw/crypto-imports-and-warm-find.txt"):
        if "case" in r and "import_s" in r:
            by.setdefault(r["case"], []).append(r)
    print("| import, fresh interpreter, 3 runs | seconds (min to max, median) | resident (kB) | modules |")
    print("| --- | --- | --- | --- |")
    for case, rs in by.items():
        t = [x["import_s"] for x in rs]
        print("| %s | %.2f to %.2f, median %.2f | %d | %d |" % (case, min(t), max(t), statistics.median(t), rs[0]["rss_kb"], rs[0]["modules"]))


if __name__ == "__main__":
    main()
