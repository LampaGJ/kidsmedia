#!/usr/bin/env python3
"""Offline test for the KidsMedia Shortcut (stdlib only).

This does not run Shortcuts.app. It reads the unsigned plist, interprets every action the shortcut uses
(variables, text tokens, If, Repeat, Menu, Choose from List, math, regex Replace and Match, URL Encode and so on)
and runs the whole action graph against a library.json served by python3 -m http.server. Answers to menus, lists
and prompts come from a script. Results are compared with a plain Python oracle written from docs/web-ui.md and
web/lib.js. The scenarios read the titles from the library file, so any library.json of schema version 1 works,
including one written by tools/build-site.py.

Play opens http://<box address>/#/play/<path>?x-success=<callback>&x-cancel=<callback> in Safari (Open URL). The test
checks that link on every play, against the encoded path of the library entry, against hand-written literal links
for known titles, and against the media file URL on the server.

usage: python3 -I test_kidsmedia.py <KidsMedia.xml> <site-dir> [--no-return]
The site dir holds data/library.json. Dummy media files are written under <site-dir>/media/.
--no-return expects a Shortcut built with RETURN_TO_SHORTCUT = False (no ?x-success=...&x-cancel=... on the link).

The same run also checks the KidsMedia Secure Setup Shortcut (issue #54), whatever XML was passed above:
../KidsMedia-Secure-Setup.xml and its signed .shortcut. That Shortcut guides a grown-up through installing the CA profile
and then asks https://kidsmedia.local/healthz. It needs no server here: every request is answered by a function in this
file, and nothing ever contacts kidsmedia.local. The checks cover the URLs the plist may hold, the Console logger actions,
the alert words, the menu and Wait to Return structure, the runs for a trusted, an empty and a failing request, a match
of the XML with what gen_secure_setup.py writes (UUIDs aside), and the signed file.
"""
import json
import os
import plistlib
import random
import re
import shutil
import socket
import subprocess
import sys
import tempfile
import time
import urllib.parse
import urllib.request
import uuid

MID = "·"


class Stop(Exception):
    pass


class Halt(Exception):
    pass


class NetError(Halt):
    pass


def render(v):
    if v is None:
        return ""
    if isinstance(v, bool):
        return "true" if v else "false"
    if isinstance(v, int):
        return str(v)
    if isinstance(v, float):
        return str(int(v)) if v == int(v) else repr(round(v, 10))
    if isinstance(v, bytes):
        return v.decode("utf-8")
    if isinstance(v, list):
        return "\n".join(render(x) for x in v)
    if isinstance(v, dict):
        return json.dumps(v, ensure_ascii=False)
    return str(v)


def num(v):
    s = render(v).strip()
    if s == "":
        raise Halt("a number was expected but the value is empty")
    return float(s)


def dict_get(v, key):
    cur = v
    for part in key.split("."):
        if isinstance(cur, dict):
            cur = cur.get(part)
        elif isinstance(cur, list) and part.isdigit():
            i = int(part) - 1  # dot notation indexes are 1-based
            cur = cur[i] if 0 <= i < len(cur) else None
        else:
            return None
    return cur


def url_encode(s, mode):
    if mode == "strict":  # encodeURIComponent plus !'()*
        return urllib.parse.quote(s, safe="")
    return urllib.parse.quote(s, safe="!$&'()*+,/:;=?@")  # urlQueryAllowed-like: the lenient worst case


class Runtime:
    def __init__(self, actions, base, hotspot, answers, enc="strict", fetch=None, seed=7):
        self.A = actions
        self.base = base
        self.hotspot = hotspot
        self.answers = list(answers)
        self.enc = enc
        self.fetch = fetch
        self.vars = {}
        self.outs = {}
        self.frames = []
        self.ui_log = []
        self.alerts = []
        self.opened = []
        self.error = None
        self.timeline = []  # every menu choice, alert, open, wait, request and log line, in the order they happen
        self.steps = 0
        self.rng = random.Random(seed)
        self.groups = {}
        for i, a in enumerate(actions):
            p = a["WFWorkflowActionParameters"]
            gid = p.get("GroupingIdentifier")
            if gid:
                g = self.groups.setdefault(gid, {"cases": []})
                mode = p["WFControlFlowMode"]
                if mode == 0:
                    g["start"] = i
                elif mode == 1:
                    g["cases"].append(i)
                else:
                    g["end"] = i

    # ---- values -------------------------------------------------------
    def getvar(self, name):
        m = re.fullmatch(r"Repeat (Item|Index)(?: (\d+))?", name)
        if m:
            depth = int(m.group(2) or 1)
            if depth > len(self.frames):
                raise Halt("%s read outside a loop of depth %d" % (name, depth))
            fr = self.frames[depth - 1]
            if m.group(1) == "Index":
                return fr["i"] + 1
            if fr["items"] is None:
                raise Halt("%s read inside a Repeat (count) loop" % name)
            return fr["items"][fr["i"]]
        if name not in self.vars:
            raise Halt("variable %r read before it was set" % name)
        return self.vars[name]

    def tok(self, t):
        typ = t.get("Type")
        if typ == "Variable":
            v = self.getvar(t["VariableName"])
        elif typ == "ActionOutput":
            if t["OutputUUID"] not in self.outs:
                raise Halt("output %r read before its action ran" % t.get("OutputName"))
            v = self.outs[t["OutputUUID"]]
        else:
            raise Halt("unsupported token type %r" % typ)
        for ag in t.get("Aggrandizements", []):
            if ag.get("Type") != "WFDictionaryValueVariableAggrandizement":
                raise Halt("unsupported aggrandizement %r" % ag.get("Type"))
            v = v.get(ag["DictionaryKey"]) if isinstance(v, dict) else None
        return v

    def val(self, x):
        if isinstance(x, dict):
            st = x.get("WFSerializationType")
            if st == "WFTextTokenString":
                return self.tstring(x)
            if st == "WFTextTokenAttachment":
                return self.tok(x["Value"])
            if x.get("Type") == "Variable" and "Variable" in x:
                return self.val(x["Variable"])
        return x

    def tstring(self, x):
        v = x["Value"]
        s = v["string"]
        rngs = {}
        for k, t in v.get("attachmentsByRange", {}).items():
            m = re.fullmatch(r"\{(\d+), (\d+)\}", k)
            rngs[int(m.group(1))] = (int(m.group(2)), t)
        units = s.encode("utf-16-le")
        n = len(units) // 2
        out = bytearray()
        i = 0
        used = 0
        while i < n:
            pair = units[2 * i:2 * i + 2]
            if i in rngs:
                ln, t = rngs[i]
                if pair != b"\xfc\xff":
                    raise Halt("attachment at %d is not on an object mark in %r" % (i, s))
                out += render(self.tok(t)).encode("utf-16-le")
                used += 1
                i += ln
            else:
                if pair == b"\xfc\xff":
                    raise Halt("object mark at %d has no attachment in %r" % (i, s))
                out += pair
                i += 1
        if used != len(rngs):
            raise Halt("unused attachments in %r" % s)
        return out.decode("utf-16-le")

    def ui(self, kind, prompt, options):
        self.ui_log.append((kind, prompt, options))
        if not self.answers:
            raise Halt("the answer script ran out at a %s prompt: %r" % (kind, prompt))
        ans = self.answers.pop(0)
        if kind == "menu":
            if ans not in options:
                raise Halt("menu answer %r is not in %r" % (ans, options))
            return ans
        if kind == "list":
            if isinstance(ans, int):  # 1-based position
                if not 1 <= ans <= len(options):
                    raise Halt("list position %d is outside 1..%d" % (ans, len(options)))
                return options[ans - 1]
            hits = [o for o in options if ans in o]
            if not hits:
                raise Halt("list answer %r matches none of %r" % (ans, options))
            return hits[0]
        return ans

    def cond(self, p):
        code = p["WFCondition"]
        inp = self.val(p["WFInput"])
        if code in (100, 101):  # has any value / does not have any value
            has = render(inp).strip() != ""
            return has if code == 100 else not has
        if code in (4, 5, 8):
            a = render(inp)
            b = render(self.val(p["WFConditionalActionString"]))
            return {4: a == b, 5: a != b, 8: a.startswith(b)}[code]
        if code in (0, 2):
            a = num(inp)
            b = float(p["WFNumberValue"])
            return a < b if code == 0 else a > b
        raise Halt("unsupported condition code %r" % code)

    # ---- run ----------------------------------------------------------
    def run(self):
        pc = 0
        try:
            while pc < len(self.A):
                self.steps += 1
                if self.steps > 600000:
                    raise Halt("step limit")
                pc = self.step(pc)
        except Stop:
            pass
        except Halt as e:
            self.error = e

    def step(self, pc):
        a = self.A[pc]
        ident = a["WFWorkflowActionIdentifier"]
        p = a["WFWorkflowActionParameters"]
        uid = p.get("UUID")
        short = ident.replace("is.workflow.actions.", "")
        res = None
        nxt = pc + 1
        if short in ("comment", "nothing"):
            pass
        elif short == "gettext":
            res = render(self.val(p["WFTextActionText"]))
            if res == "http://kidsmedia.local":  # the one deviation: point the box address at the test server
                res = self.base
            elif res == "http://10.42.0.1":
                res = self.hotspot
        elif short == "number":
            f = float(render(self.val(p["WFNumberActionNumber"])))
            res = int(f) if f == int(f) else f
        elif short == "setvariable":
            res = self.val(p["WFInput"])
            self.vars[p["WFVariableName"]] = res
        elif short == "appendvariable":
            name = p["WFVariableName"]
            cur = self.vars.get(name)
            cur = [] if cur is None else (cur if isinstance(cur, list) else [cur])
            res = cur + [self.val(p["WFInput"])]
            self.vars[name] = res
        elif short == "conditional":
            g = self.groups[p["GroupingIdentifier"]]
            mode = p["WFControlFlowMode"]
            if mode == 0:
                if not self.cond(p):
                    nxt = (g["cases"][0] if g["cases"] else g["end"]) + 1
            elif mode == 1:
                nxt = g["end"] + 1
        elif short in ("repeat.count", "repeat.each"):
            g = self.groups[p["GroupingIdentifier"]]
            mode = p["WFControlFlowMode"]
            if mode == 0:
                if short == "repeat.count":
                    items = None
                    total = int(num(self.val(p["WFRepeatCount"])))
                else:
                    items = self.val(p["WFInput"])
                    items = items if isinstance(items, list) else ([] if items is None else [items])
                    total = len(items)
                if total == 0:
                    nxt = g["end"] + 1
                else:
                    self.frames.append({"i": 0, "total": total, "items": items, "start": pc})
            elif mode == 2:
                fr = self.frames[-1]
                fr["i"] += 1
                if fr["i"] < fr["total"]:
                    nxt = fr["start"] + 1
                else:
                    self.frames.pop()
        elif short == "choosefrommenu":
            g = self.groups[p["GroupingIdentifier"]]
            mode = p["WFControlFlowMode"]
            if mode == 0:
                items = p["WFMenuItems"]
                titles = [self.A[c]["WFWorkflowActionParameters"]["WFMenuItemTitle"] for c in g["cases"]]
                if titles != items:
                    raise Halt("menu cases %r do not match items %r" % (titles, items))
                choice = self.ui("menu", render(self.val(p["WFMenuPrompt"])), items)
                self.timeline.append(("menu", choice))
                nxt = g["cases"][items.index(choice)] + 1
            elif mode == 1:
                nxt = g["end"] + 1
        elif short == "choosefromlist":
            lst = self.val(p["WFInput"])
            if not isinstance(lst, list) or not lst:
                raise Halt("Choose from List got %r" % (lst,))
            res = self.ui("list", render(self.val(p["WFChooseFromListActionPrompt"])), [render(x) for x in lst])
        elif short == "ask":
            res = self.ui("ask", render(self.val(p["WFAskActionPrompt"])), None)
        elif short == "alert":
            al = (render(self.val(p["WFAlertActionTitle"])), render(self.val(p["WFAlertActionMessage"])))
            self.alerts.append(al)
            self.timeline.append(("alert",) + al)
        elif short == "exit":
            raise Stop()
        elif short == "getvalueforkey":
            res = dict_get(self.val(p["WFInput"]), p["WFDictionaryKey"])
        elif short == "count":
            v = self.val(p["Input"])
            if self.val(p["WFInput"]) != v:
                raise Halt("the two count inputs differ")
            res = len(v) if isinstance(v, list) else (0 if v is None else 1)
        elif short == "math":
            x = num(self.val(p["WFInput"]))
            y = num(self.val(p["WFMathOperand"]))
            op = p.get("WFMathOperation")
            if op is None:
                r = x + y
            elif op == "-":
                r = x - y
            elif op == "×":
                r = x * y
            elif op == "÷":
                r = x / y
            elif op == "…":
                if p.get("WFScientificMathOperation") != "Modulus":
                    raise Halt("unsupported scientific operation")
                r = x % num(self.val(p["WFScientificMathOperand"]))
            else:
                raise Halt("unsupported math operation %r" % op)
            res = int(r) if r == int(r) else r
        elif short == "text.replace":
            s = render(self.val(p["WFInput"]))
            find = p["WFReplaceTextFind"]
            rep = render(self.val(p.get("WFReplaceTextReplace", "")))
            flags = 0 if p.get("WFReplaceTextCaseSensitive", True) else re.I
            pat = find if p.get("WFReplaceTextRegularExpression") else re.escape(find)
            res = re.sub(pat, lambda m: rep, s, flags=flags)
        elif short == "text.split":
            res = render(self.val(p["text"])).split("\n")
        elif short == "text.match":
            s = render(self.val(p["text"]))
            pat = render(self.val(p["WFMatchTextPattern"]))
            flags = 0 if p.get("WFMatchTextCaseSensitive", True) else re.I
            res = [m.group(0) for m in re.finditer(pat, s, flags)]
        elif short == "urlencode":
            if p.get("WFEncodeMode") != "Encode":
                raise Halt("only Encode is used")
            res = url_encode(render(self.val(p["WFInput"])), self.enc)
        elif short == "getitemfromlist":
            lst = self.val(p["WFInput"])
            spec = p["WFItemSpecifier"]
            if spec == "Item At Index":
                idx = int(num(self.val(p["WFItemIndex"])))
                res = lst[idx - 1] if 1 <= idx <= len(lst) else None
            elif spec == "Random Item":
                res = self.rng.choice(lst)
            else:
                raise Halt("unsupported item specifier %r" % spec)
        elif short == "downloadurl":
            url = render(self.val(p["WFURL"]))
            self.timeline.append(("fetch", url))
            if self.fetch is not None:
                res = self.fetch(url)
            else:
                try:
                    res = urllib.request.urlopen(url, timeout=5).read()
                except Exception as e:  # Shortcuts shows its own error banner here and stops
                    raise NetError("transport failure: %s" % e)
        elif short == "detect.dictionary":
            try:
                res = json.loads(self.val(p["WFInput"]))
            except Exception as e:
                raise Halt("Detect Dictionary failed: %s" % e)
        elif short == "openurl":
            self.opened.append(render(self.val(p["WFInput"])))
            self.timeline.append(("open", self.opened[-1]))
        elif short == "url":
            res = render(self.val(p["WFURLActionURL"]))
        elif short == "waittoreturn":
            self.timeline.append(("wait",))
        elif short == "openapp":
            self.timeline.append(("app", p["WFAppIdentifier"]))
        elif ident.startswith("com.alexhay.Console."):  # the Console app's logger actions
            kind = ident.rsplit(".", 1)[1]
            if kind == "LogMessageIntent":
                self.timeline.append(("log", render(self.val(p["title"])), render(self.val(p["messages"]))))
            else:
                self.timeline.append(("log", kind, ""))
        else:
            raise Halt("action not covered by the test runtime: %s" % ident)
        if uid is not None:
            self.outs[uid] = res
        return nxt


# ---- oracle (plain Python from docs/web-ui.md and web/lib.js) ----------------
def runtime_text(mins):
    h, m = divmod(mins, 60)
    return "%dh %dm" % (h, m) if h else "%dm" % m


def plural(n, word):
    return "%d %s" % (n, word) if n == 1 else "%d %ss" % (n, word)


def fmtnum(f):
    return str(int(f)) if f == int(f) else repr(f)


def head(m):
    return m["title"] + (" (%d)" % m["year"] if m.get("year") else "")


def movie_line(i, m):
    return "%d %s %s %s %s" % (i, MID, head(m), MID, runtime_text(m["files"][0]["durationMin"]))


def show_line(i, s):
    n_ep = sum(len(se["episodes"]) for se in s["seasons"])
    return "TV%d %s %s %s %s %s %s" % (i, MID, s["title"], MID, plural(len(s["seasons"]), "season"), MID,
                                       plural(n_ep, "episode"))


def season_line(i, se):
    return "%d %s %s %s %s" % (i, MID, se["name"], MID, plural(len(se["episodes"]), "episode"))


def episode_label(se, e):
    parts = []
    if se.get("number") is not None:
        parts.append("S%02d" % se["number"])
    if e.get("episode") is not None:
        parts.append("E%02d" % e["episode"])
        if e.get("episodeEnd"):
            parts.append("-E%02d" % e["episodeEnd"])
    return "".join(parts)


def episode_line(i, se, e):
    label = episode_label(se, e)
    fields = [str(i)] + ([label] if label else []) + [e["title"], "%d min" % e["durationMin"]]
    return (" %s " % MID).join(fields)


def quality_text(f):
    b = f["bitrateMbps"]
    if b > 12:
        return "High quality file (%s Mbps), may stutter on Wi-Fi." % fmtnum(b)
    return "Bit rate: %s Mbps." % fmtnum(b)


PLAY_ITEM = "Play"  # the detail-menu item that opens the web app
RETURN_URL = "shortcuts://run-shortcut?name=KidsMedia"  # what both callbacks must decode to
RETURN_ENC = "shortcuts%3A%2F%2Frun-shortcut%3Fname%3DKidsMedia"  # the same, written out by hand (not computed)
EXPECT_RETURN = True  # False with --no-return: the Shortcut was built with RETURN_TO_SHORTCUT = False


def seg(s):
    return urllib.parse.quote(s, safe="")


def enc_path(path):
    """The path as the link carries it: each segment percent-encoded, slashes kept."""
    return "/".join(seg(x) for x in path.split("/"))


def media_url(base, path):
    return base + "/media/" + enc_path(path)


def link_params():
    return "?x-success=%s&x-cancel=%s" % (RETURN_ENC, RETURN_ENC) if EXPECT_RETURN else ""


def deep_link_expected(base, path):
    return base + "/#/play/" + enc_path(path) + link_params()


# Hand-written links for known titles: everything but A-Z a-z 0-9 - . _ ~ is escaped (RFC 3986), slashes stay.
# Entries that the loaded library does not hold are skipped; the sample and the real-tool fixture hold different ones.
LITERALS = [
    ("Movies/Ben & Holly's Little Kingdom (2009)/Ben & Holly's Little Kingdom (2009).mp4",  # space ( ) & ' in one path
     "Movies/Ben%20%26%20Holly%27s%20Little%20Kingdom%20%282009%29/Ben%20%26%20Holly%27s%20Little%20Kingdom%20%282009%29.mp4"),
    ("Movies/Mr. Peabody & Sherman/Mr. Peabody & Sherman (1080p HD).mp4",
     "Movies/Mr.%20Peabody%20%26%20Sherman/Mr.%20Peabody%20%26%20Sherman%20%281080p%20HD%29.mp4"),
    ("Movies/Mr. Peabody & Sherman/Mr. Peabody & Sherman (720p).mp4",
     "Movies/Mr.%20Peabody%20%26%20Sherman/Mr.%20Peabody%20%26%20Sherman%20%28720p%29.mp4"),
    ("Movies/The Lion King/The Lion King (2019).mp4",
     "Movies/The%20Lion%20King/The%20Lion%20King%20%282019%29.mp4"),
    ("Movies/The Lion King (2019)/The Lion King (2019).mp4",
     "Movies/The%20Lion%20King%20%282019%29/The%20Lion%20King%20%282019%29.mp4"),
    ("Movies/A Bug's Life/A Bug's Life, Remastered.mkv",
     "Movies/A%20Bug%27s%20Life/A%20Bug%27s%20Life%2C%20Remastered.mkv"),
    ("Movies/A Bug's Life, Remastered/A Bug's Life, Remastered.mp4",
     "Movies/A%20Bug%27s%20Life%2C%20Remastered/A%20Bug%27s%20Life%2C%20Remastered.mp4"),
    ("Movies/Where's Wally?/Where's Wally?.mp4",  # a literal ? must be %3F or it ends the path
     "Movies/Where%27s%20Wally%3F/Where%27s%20Wally%3F.mp4"),
    ("TV/Bluey/Season 2/Bluey - S02E12 - Bob Bilby, the Sequel.mp4",
     "TV/Bluey/Season%202/Bluey%20-%20S02E12%20-%20Bob%20Bilby%2C%20the%20Sequel.mp4"),
    ("TV Shows/Bluey/Season 2/Bluey - S02E12 - Bob Bilby, the Sequel.mp4",
     "TV%20Shows/Bluey/Season%202/Bluey%20-%20S02E12%20-%20Bob%20Bilby%2C%20the%20Sequel.mp4"),
    ("TV/Teen Titans/Extras/Bonus Reel #5.mp4",  # a literal # must be %23
     "TV/Teen%20Titans/Extras/Bonus%20Reel%20%235.mp4"),
    ("TV Shows/Teen Titans/Extras/05 Bonus Reel #5.mp4",
     "TV%20Shows/Teen%20Titans/Extras/05%20Bonus%20Reel%20%235.mp4"),
]


# ---- harness ---------------------------------------------------------------
RESULTS = {"checks": 0, "fail": 0}


def parse_link(url, base):
    """(encoded path, query or None) when url is <base>/#/play/<path>[?<query>], else None."""
    m = re.fullmatch(re.escape(base) + r"/#/play/([^?#]*)(?:\?([^#]*))?", url)
    return (m.group(1), m.group(2)) if m else None


def check(cond, label, detail=""):
    RESULTS["checks"] += 1
    if not cond:
        RESULTS["fail"] += 1
        print("  FAIL %s %s" % (label, detail))
    return cond


def free_port():
    s = socket.socket()
    s.bind(("127.0.0.1", 0))
    port = s.getsockname()[1]
    s.close()
    return port


def prompts(rt, kind):
    return [(p, o) for k, p, o in rt.ui_log if k == kind]


def check_play(rt, base, path, label):
    """The one Open URL the run made must be <base>/#/play/<encoded path>[?x-success=...&x-cancel=...]."""
    ok = check(len(rt.opened) == 1, label + ": Open URL ran once", repr(rt.opened))
    if not ok:
        return
    url = rt.opened[0]
    parsed = parse_link(url, base)
    if not check(parsed is not None, label + ": link has the form <box address>/#/play/<path>[?params]", url):
        return
    ep, query = parsed
    check(url.startswith("http://") and url.count("#") == 1, label + ": an http link with exactly one #", url)
    check(url.count("?") == (1 if EXPECT_RETURN else 0), label + ": the only ? is the one that starts the params", url)
    check([urllib.parse.unquote(x) for x in ep.split("/")] == path.split("/"),
          label + ": the decoded path segments are the library path", ep)
    if rt.enc == "strict":
        check(ep == enc_path(path), label + ": the path equals the oracle exactly", ep)
    check(not re.search(r"[ #?&+]", ep), label + ": no raw space, #, ?, & or + in the path", ep)
    check(re.fullmatch(r"(?:[^%]|%[0-9A-Fa-f]{2})*", ep) is not None, label + ": every % in the path starts an escape", ep)
    if EXPECT_RETURN:
        check(query == "x-success=%s&x-cancel=%s" % (RETURN_ENC, RETURN_ENC),
              label + ": x-success and x-cancel are the encoded return link", repr(query))
        check(urllib.parse.parse_qs(query or "") == {"x-success": [RETURN_URL], "x-cancel": [RETURN_URL]},
              label + ": both callbacks decode to " + RETURN_URL, repr(query))
    else:
        check(query is None, label + ": no params on the link when the return is off", repr(query))
    try:  # the same path string appended to /media/ is the file on the box
        urllib.request.urlopen(base + "/media/" + ep, timeout=5).read()
        check(True, label + ": /media/<path> answers 200 from the server")
    except Exception as e:
        check(False, label + ": /media/<path> answers 200 from the server", str(e))


def find(seq, frag, key="title"):
    hits = [x for x in seq if frag in str(x[key])]
    if len(hits) != 1:
        raise SystemExit("library does not fit the scenarios: %r matches %d entries in %s" % (frag, len(hits), key))
    return hits[0]


# ---- KidsMedia Secure Setup (issue #54) -------------------------------------------------------------------------
HERE = os.path.dirname(os.path.abspath(__file__))
SECURE_XML = os.path.normpath(os.path.join(HERE, os.pardir, "KidsMedia-Secure-Setup.xml"))
SECURE_SIGNED = SECURE_XML[:-len(".xml")] + ".shortcut"
SECURE_GEN = os.path.join(HERE, "gen_secure_setup.py")
S_NAME = "KidsMedia Secure Setup"
S_HEALTH = "https://kidsmedia.local/healthz"
S_PROFILE = "http://kidsmedia.local/ca/KidsMedia-Local-CA.mobileconfig"
S_PAGE = "http://kidsmedia.local/secure"  # allowed in the plist; the Shortcut does not use it
S_PREFS_PROFILE = "prefs:root=General&path=ManagedConfigurationList/PurgatoryInstallRequested"
S_PREFS_ABOUT = "prefs:root=General&path=About"
S_ALLOWED = {S_HEALTH, S_PROFILE, S_PAGE, S_PREFS_PROFILE, S_PREFS_ABOUT}
S_SETTINGS = "com.apple.Preferences"
S_URL_RE = re.compile(r"[A-Za-z][A-Za-z0-9+.\-]*:[^\s\"'<>￼]+")
S_UUID_RE = re.compile(r"[0-9A-F]{8}-[0-9A-F]{4}-[0-9A-F]{4}-[0-9A-F]{4}-[0-9A-F]{12}")
# The words the grown-up reads, written out here by hand. The steps and the two "secure mode is on" lines are the
# owner's wording from issue #54; the menu, the hints and the Check path's "not on yet" line are the builder's.
S_MENU = ["Set up secure mode", "Check secure mode"]
S_MENU_PROMPT = ("KidsMedia Secure Setup\n\nThis lets your iPad trust the KidsMedia box. It takes 3 steps. "
                 "What would you like to do?")
S_STEP1 = ("Step 1 of 3: Download the profile. Safari will say a website is trying to download a configuration "
           "profile. Tap Allow, then Close.")
S_STEP2 = ("Step 2 of 3: Install it. In Settings tap Profile Downloaded at the top, then Install (top right), enter the "
           "passcode, tap Install twice, then Done. iOS says Not Signed: that is expected.")
S_STEP3 = ("Step 3 of 3: Turn the trust on. Settings > General > About > Certificate Trust Settings > switch on "
           "KidsMedia Local CA > Continue. This is the step people miss.")
S_ON_ALREADY = "Secure mode is already on. Nothing to do."
S_ON_DONE = "Secure mode is on. You can now turn on Tilt and shake in the grown-ups settings."
S_OFF_SETUP = ("Not trusted yet. Check step 3: Settings > General > About > Certificate Trust Settings > KidsMedia "
               "Local CA must be switched on. Then run this Shortcut again.")
S_OFF_CHECK = "Secure mode is not on yet. Run this Shortcut again and choose Set up secure mode."
S_HINT_SETUP = ("Checking now. If Shortcuts shows an error next, it is not trusted yet. Check step 3, then run this "
                "Shortcut again.")
S_HINT_CHECK = ("Checking now. If Shortcuts shows an error next, secure mode is not on yet. Run this Shortcut again "
                "and choose Set up secure mode.")
S_DEEP2, S_DEEP3, S_PLAIN = "Open the profile page", "Open the About page", "Open Settings"


def s_strings(x):
    if isinstance(x, str):
        yield x
    elif isinstance(x, dict):
        for k, v in x.items():
            yield from s_strings(k)
            yield from s_strings(v)
    elif isinstance(x, list):
        for v in x:
            yield from s_strings(v)


def s_uuid_normalized(doc):
    """The plist as JSON with each UUID replaced by the order it first appears in, so two builds can be compared."""
    seen = {}
    return S_UUID_RE.sub(lambda m: seen.setdefault(m.group(0), "U%d" % len(seen)),
                         json.dumps(doc, sort_keys=True, ensure_ascii=False))


def secure_setup_checks():
    print("12 KidsMedia Secure Setup: file, URLs, logger, structure, signed file")
    if not check(os.path.isfile(SECURE_XML), "the unsigned XML exists", SECURE_XML):
        return
    raw = open(SECURE_XML, "rb").read()
    doc = plistlib.loads(raw)
    actions = doc["WFWorkflowActions"]
    idents = [a["WFWorkflowActionIdentifier"] for a in actions]
    prm = [a["WFWorkflowActionParameters"] for a in actions]
    CMT, LOGP = "is.workflow.actions.comment", "com.alexhay.Console."
    logged = any(i.startswith(LOGP) for i in idents)

    def real(i):  # neither a Comment nor a logger action
        return idents[i] != CMT and not idents[i].startswith(LOGP)

    check(doc.get("WFWorkflowName") == S_NAME, "the Shortcut is named exactly " + S_NAME, repr(doc.get("WFWorkflowName")))
    icon = doc.get("WFWorkflowIcon", {})
    check(isinstance(icon.get("WFWorkflowIconGlyphNumber"), int) and isinstance(icon.get("WFWorkflowIconStartColor"), int),
          "the icon glyph and colour are set", repr(icon))
    check(idents[:2] == [CMT, CMT] and prm[1]["WFCommentActionText"].startswith(
        "Shortcuts generated by Shortcuts Playground. May contain mistakes."),
          "the first two actions are Comments and the second carries the generated-by line")
    other = sorted({i for i in idents if not (i.startswith("is.workflow.actions.") or i.startswith(LOGP))})
    check(other == [], "every action is a built-in Shortcuts action or a Console logger action", repr(other))
    check(plistlib.loads(plistlib.dumps(doc, fmt=plistlib.FMT_BINARY)) == doc
          and plistlib.dumps(doc, fmt=plistlib.FMT_XML, sort_keys=True) == raw,
          "the plist round-trips (XML to binary and back) and the file is the plist writer's own XML")

    # -- URLs: only the three kidsmedia.local URLs and the two prefs: links; no key; no callbacks
    found = {}
    for s in s_strings(doc):
        for m in S_URL_RE.finditer(s):
            u = m.group(0).rstrip(".,;:)")
            found[u] = found.get(u, 0) + 1
    check(set(found) <= S_ALLOWED, "every URL in the plist is one of the three kidsmedia.local URLs or the two prefs: links",
          repr(sorted(set(found) - S_ALLOWED)))
    for u in (S_HEALTH, S_PROFILE, S_PREFS_PROFILE, S_PREFS_ABOUT):
        check(u in found, "the plist holds " + u)
    check(not re.search(rb"PRIVATE KEY|BEGIN CERTIFICATE|BEGIN RSA|BEGIN EC", raw), "no private key or certificate text in the file")
    check(b"shortcuts://" not in raw and b"x-callback" not in raw and b"x-error" not in raw,
          "no callback links: the Shortcut never asks to be called back")

    # -- UUIDs
    uu = [p["UUID"] for p in prm if "UUID" in p]
    gi = [p["GroupingIdentifier"] for p in prm if "GroupingIdentifier" in p]

    def good(u):
        try:
            return str(uuid.UUID(u)).upper() == u and len(set(u.replace("-", ""))) > 1
        except ValueError:
            return False
    check(len(set(uu)) == len(uu), "every action UUID is unique")
    check(all(good(u) for u in uu + gi), "every UUID and grouping id is an uppercase UUID that is not one repeated character")

    # -- control flow: groups, menus, Ifs
    groups = {}
    for i, p in enumerate(prm):
        if "GroupingIdentifier" in p:
            groups.setdefault(p["GroupingIdentifier"], []).append((p["WFControlFlowMode"], i))

    def shape(mem):
        modes = [m for m, _ in mem]
        return modes[0] == 0 and modes[-1] == 2 and modes.count(0) == 1 and modes.count(2) == 1
    check(len(groups) == 5 and all(shape(m) for m in groups.values()),
          "five groups (3 menus, 2 Ifs), each with one start and one end in order", repr(len(groups)))
    menus = {}
    for mem in groups.values():
        if idents[mem[0][1]] == "is.workflow.actions.choosefrommenu":
            st = prm[mem[0][1]]
            pr = st["WFMenuPrompt"] if isinstance(st["WFMenuPrompt"], str) else repr(st["WFMenuPrompt"])
            menus[pr] = (st["WFMenuItems"], [prm[i]["WFMenuItemTitle"] for m, i in mem if m == 1])
    check(len(menus) == 3 and all(items == cases for items, cases in menus.values()),
          "three menus, and each one's cases match its items", repr(menus))
    check(menus.get(S_MENU_PROMPT, ([], []))[0] == S_MENU, "the main menu offers Set up secure mode and Check secure mode")
    check(menus.get(S_STEP2, ([], []))[0] == [S_DEEP2, S_PLAIN], "step 2 is a menu: the profile page link, or Open Settings")
    check(menus.get(S_STEP3, ([], []))[0] == [S_DEEP3, S_PLAIN], "step 3 is a menu: the About page link, or Open Settings")
    al = [(p["WFAlertActionTitle"], p["WFAlertActionMessage"], p["WFAlertActionCancelButtonShown"])
          for i, p in zip(idents, prm) if i == "is.workflow.actions.alert"]
    check(sorted(m for _, m, _ in al) == sorted([S_STEP1, S_HINT_SETUP, S_HINT_CHECK, S_ON_ALREADY, S_ON_DONE,
                                                 S_OFF_SETUP, S_OFF_CHECK]),
          "the seven alerts say exactly these words", repr(sorted(m for _, m, _ in al)))
    check(all(t == S_NAME and c is False for t, _, c in al), "every alert is titled with the Shortcut's name and has only an OK button")
    conds = [p for i, p in zip(idents, prm) if i == "is.workflow.actions.conditional" and p["WFControlFlowMode"] == 0]
    check(len(conds) == 2 and all(p["WFCondition"] == 100 for p in conds),
          "both Ifs test 'has any value' (code 100)", repr([p["WFCondition"] for p in conds]))
    check(all(p["WFInput"]["Variable"]["Value"].get("VariableName") == "Health Reply" for p in conds),
          "both Ifs test the Health Reply text copy")
    check(not any("WFConditionalActionString" in p or "WFNumberValue" in p for p in prm),
          "no If compares anything with a literal, so the reply is never text-tested (REPLY_CONTRACT rule 2)")
    dl = [i for i, x in enumerate(idents) if x == "is.workflow.actions.downloadurl"]
    check(len(dl) == 2 and all(prm[i].get("WFHTTPMethod") == "GET" for i in dl), "two Get Contents of URL actions, both GET")
    check(all(prm[i]["WFURL"]["Value"]["string"] == "￼"
              and prm[i]["WFURL"]["Value"]["attachmentsByRange"]["{0, 1}"].get("VariableName") == "Health URL" for i in dl),
          "both requests fetch the Health URL variable and nothing else")
    check(all(idents[i + 1] == "is.workflow.actions.gettext"
              and prm[i + 1]["WFTextActionText"]["Value"]["attachmentsByRange"]["{0, 1}"]["OutputUUID"] == prm[i]["UUID"]
              for i in dl), "right after each request a Text action copies the reply, so the If tests a Text copy")
    waits = [i for i, x in enumerate(idents) if x == "is.workflow.actions.waittoreturn"]

    def prev_real(i):
        j = i - 1
        while j >= 0 and not real(j):
            j -= 1
        return idents[j] if j >= 0 else None
    check(len(waits) == 5 and all(prev_real(i) in ("is.workflow.actions.openurl", "is.workflow.actions.openapp") for i in waits),
          "five Wait to Return actions, each straight after an Open URL or an Open App", repr(len(waits)))
    apps = [p for i, p in zip(idents, prm) if i == "is.workflow.actions.openapp"]
    check(len(apps) == 2 and all(p["WFAppIdentifier"] == S_SETTINGS and p["WFSelectedApp"]["BundleIdentifier"] == S_SETTINGS
                                 for p in apps), "both Open App actions open Settings (" + S_SETTINGS + ")")
    check(idents.count("is.workflow.actions.openurl") == 3, "three Open URL actions: the profile link and the two prefs: links")

    # -- the logger (Console app): Start Logging and Log Device Details first, a line around every outside step
    if logged:
        lg = [i for i, x in enumerate(idents) if x.startswith(LOGP)]
        names = [idents[i].rsplit(".", 1)[1] for i in lg]
        once = names.count("StartLoggingIntent") == 1 and names.count("LogDeviceDetailsIntent") == 1
        check(once, "one Start Logging and one Log Device Details")
        first_real = next(i for i in range(len(idents)) if real(i))
        check(once and lg[names.index("StartLoggingIntent")] < lg[names.index("LogDeviceDetailsIntent")] < first_real,
              "Start Logging, then Log Device Details, come right after the leading Comments")
        check(all(prm[i]["AppIntentDescriptor"] == {"AppIntentIdentifier": idents[i].rsplit(".", 1)[1],
                                                    "BundleIdentifier": "com.alexhay.Console", "Name": "Logger",
                                                    "TeamIdentifier": "QRVYSKD5TN"} for i in lg),
              "every logger action carries the Console descriptor (bundle com.alexhay.Console, team QRVYSKD5TN)")
        lm = [prm[i] for i in lg if idents[i].endswith("LogMessageIntent")]

        def text_of(m):
            return m if isinstance(m, str) else m["Value"]["string"]
        check(len(lm) >= 10 and all(p["title"].strip() and text_of(p["messages"]).replace("￼", "").strip() for p in lm),
              "no Log Message has an empty title or message", repr(len(lm)))
        check(all(idents[i - 1].endswith("LogMessageIntent") for i in dl), "a Log Message comes right before each request")

        def has_var(p, name):
            m = p["messages"]
            return not isinstance(m, str) and any(t.get("VariableName") == name
                                                  for t in m["Value"]["attachmentsByRange"].values())
        check(all(idents[i + 3].endswith("LogMessageIntent") and has_var(prm[i + 3], "Health Reply") for i in dl),
              "the reply text is logged right after each request")
        outside = [i for i, x in enumerate(idents) if x in ("is.workflow.actions.openurl", "is.workflow.actions.openapp")]
        check(all(idents[i - 1].endswith("LogMessageIntent") for i in outside), "a Log Message comes right before each Open URL and Open App")
        marks = [i for i, x in enumerate(idents)
                 if (x == "is.workflow.actions.choosefrommenu" and prm[i]["WFControlFlowMode"] == 1)
                 or (x == "is.workflow.actions.conditional" and prm[i]["WFControlFlowMode"] in (0, 1))]
        check(len(marks) == 10 and all(idents[i + 1].endswith("LogMessageIntent") for i in marks),
              "each Menu case and each If branch starts with a Log Message (6 menu cases, 2 Ifs with an Otherwise)", repr(len(marks)))
    else:
        check(not any(i.startswith(LOGP) for i in idents), "built without the logger: no Console action is left in the file")

    # -- the XML is what the generator writes (UUIDs aside)
    tmpd = tempfile.mkdtemp(prefix="km-secure-")
    try:
        regen = os.path.join(tmpd, "regen.xml")
        r = subprocess.run([sys.executable, "-I", SECURE_GEN, regen], capture_output=True, text=True, timeout=120)
        if check(r.returncode == 0 and os.path.isfile(regen), "gen_secure_setup.py runs", (r.stderr or "")[-300:]):
            check(s_uuid_normalized(plistlib.load(open(regen, "rb"))) == s_uuid_normalized(doc),
                  "the XML is exactly what gen_secure_setup.py writes (UUIDs aside)")
    finally:
        shutil.rmtree(tmpd, ignore_errors=True)

    # -- the signed file
    if check(os.path.isfile(SECURE_SIGNED), "the signed .shortcut exists", SECURE_SIGNED):
        sraw = open(SECURE_SIGNED, "rb").read()
        check(len(sraw) > 20000, "the signed file is not empty (the signature adds about 19 KB)", str(len(sraw)))
        check(sraw[:4] == b"AEA1", "the signed file is an Apple Encrypted Archive, the container shortcuts sign writes", repr(sraw[:4]))
        check(sraw != raw, "the signed file is not the unsigned XML")

    # -- runs: every request is answered here, nothing contacts kidsmedia.local
    print("13 KidsMedia Secure Setup: runs for a trusted, an empty and a failing request")

    def trusted(url):
        return b"ok"

    def empty(url):
        return b""

    def failing(url):
        raise NetError("the certificate for this server is not trusted")

    def ev(rt):
        return [e for e in rt.timeline if e[0] != "log"]

    T = S_NAME
    start = [("menu", S_MENU[0]), ("alert", T, S_STEP1), ("open", S_PROFILE), ("wait",)]
    deep2 = [("menu", S_DEEP2), ("open", S_PREFS_PROFILE), ("wait",)]
    plain2 = [("menu", S_PLAIN), ("app", S_SETTINGS), ("wait",)]
    deep3 = [("menu", S_DEEP3), ("open", S_PREFS_ABOUT), ("wait",)]
    plain3 = [("menu", S_PLAIN), ("app", S_SETTINGS), ("wait",)]

    def finish(hint, last=None):
        return [("alert", T, hint), ("fetch", S_HEALTH)] + ([("alert", T, last)] if last else [])

    runs = []

    def scenario(label, answers, fetch, want, error=None):
        rt = Runtime(actions, "http://127.0.0.1:9", "http://127.0.0.1:9", answers, fetch=fetch)
        rt.run()
        runs.append(rt)
        if error:
            check(isinstance(rt.error, error), label + ": the request fails and Shortcuts stops with its own error", repr(rt.error))
        else:
            check(rt.error is None, label + ": no runtime error", repr(rt.error))
        check(rt.answers == [], label + ": every scripted answer was used", repr(rt.answers))
        check(ev(rt) == want, label + ": menus, alerts, opens, waits and the request happen in this order", repr(ev(rt)))
        return rt

    r1 = scenario("setup, both deep links, trusted", [S_MENU[0], S_DEEP2, S_DEEP3], trusted,
                  start + deep2 + deep3 + finish(S_HINT_SETUP, S_ON_DONE))
    scenario("setup, both Open Settings buttons, trusted", [S_MENU[0], S_PLAIN, S_PLAIN], trusted,
             start + plain2 + plain3 + finish(S_HINT_SETUP, S_ON_DONE))
    scenario("setup, deep link then Open Settings, trusted", [S_MENU[0], S_DEEP2, S_PLAIN], trusted,
             start + deep2 + plain3 + finish(S_HINT_SETUP, S_ON_DONE))
    scenario("setup, Open Settings then deep link, trusted", [S_MENU[0], S_PLAIN, S_DEEP3], trusted,
             start + plain2 + deep3 + finish(S_HINT_SETUP, S_ON_DONE))
    scenario("check, trusted", [S_MENU[1]], trusted, [("menu", S_MENU[1])] + finish(S_HINT_CHECK, S_ON_ALREADY))
    r6 = scenario("check, empty reply", [S_MENU[1]], empty, [("menu", S_MENU[1])] + finish(S_HINT_CHECK, S_OFF_CHECK))
    scenario("setup, empty reply", [S_MENU[0], S_DEEP2, S_DEEP3], empty,
             start + deep2 + deep3 + finish(S_HINT_SETUP, S_OFF_SETUP))
    r8 = scenario("check, request fails", [S_MENU[1]], failing, [("menu", S_MENU[1])] + finish(S_HINT_CHECK), NetError)
    r9 = scenario("setup, request fails", [S_MENU[0], S_DEEP2, S_DEEP3], failing,
                  start + deep2 + deep3 + finish(S_HINT_SETUP), NetError)

    mp = prompts(r1, "menu")
    check([p for p, _ in mp] == [S_MENU_PROMPT, S_STEP2, S_STEP3],
          "the three menus show the main prompt, then step 2 and step 3, word for word", repr([p for p, _ in mp]))
    check([o for _, o in mp] == [S_MENU, [S_DEEP2, S_PLAIN], [S_DEEP3, S_PLAIN]],
          "the buttons: the two modes, then a link and Open Settings for each Settings step", repr([o for _, o in mp]))
    for lbl, rt in (("failing check", r8), ("failing setup", r9)):
        evs = ev(rt)
        check(not any("Secure mode is" in e[2] for e in rt.timeline if e[0] == "alert"), lbl + ": no 'Secure mode is on' alert is shown")
        check(bool(rt.timeline) and rt.timeline[-1] == ("fetch", S_HEALTH), lbl + ": the request is the last thing that ran")
        check(len(evs) >= 2 and evs[-2][0] == "alert" and "shows an error" in evs[-2][2],
              lbl + ": the alert that says what an error means came just before the request")
    check({e[1] for rt in runs for e in rt.timeline if e[0] == "fetch"} == {S_HEALTH},
          "the only request any run makes is Get Contents of URL on " + S_HEALTH)
    check(all(sum(1 for e in rt.timeline if e[0] == "fetch") == 1 for rt in runs), "each run makes exactly one request")
    check({e[1] for rt in runs for e in rt.timeline if e[0] == "open"} == {S_PROFILE, S_PREFS_PROFILE, S_PREFS_ABOUT},
          "Open URL goes only to the profile link and the two prefs: links")
    check({e[1] for rt in runs for e in rt.timeline if e[0] == "app"} == {S_SETTINGS}, "Open App goes only to Settings")

    def waits_follow(rt):
        kinds = [e[0] for e in ev(rt)]
        return all(i > 0 and kinds[i - 1] in ("open", "app") for i, k in enumerate(kinds) if k == "wait")
    check(all(waits_follow(rt) for rt in runs), "in every run each Wait to Return comes straight after an Open URL or an Open App")
    def logs_of(rt):
        return [e for e in rt.timeline if e[0] == "log"]
    if logged:
        lg1 = logs_of(r1)
        check(lg1[:2] == [("log", "StartLoggingIntent", ""), ("log", "LogDeviceDetailsIntent", "")],
              "the log starts with Start Logging and Log Device Details")
        check(("log", "Check reply", "Reply text: ok") in r1.timeline, "the reply text goes to the log")
        check(lg1[-1:] == [("log", "Check result", "Trusted: the https request worked.")],
              "the last log line of a good run says Trusted")
        check(logs_of(r6)[-1:] == [("log", "Check result", "Not trusted: the reply was empty.")],
              "the last log line of an empty-reply run says Not trusted")
        check(logs_of(r8)[-1:] == [("log", "Check", "Asking " + S_HEALTH)],
              "after a failed request the last log line is the one before the request, so the log names the step that stopped",
              repr(logs_of(r8)[-1:]))
        check(all(e[1] and e[2] for rt in runs for e in rt.timeline if e[0] == "log"
                  and e[1] not in ("StartLoggingIntent", "LogDeviceDetailsIntent")), "no Log Message is empty in any run")


def main():
    global EXPECT_RETURN
    EXPECT_RETURN = "--no-return" not in sys.argv[1:]
    xml_path, site = [a for a in sys.argv[1:] if a != "--no-return"][:2]
    actions = plistlib.load(open(xml_path, "rb"))["WFWorkflowActions"]
    lib = json.load(open(os.path.join(site, "data", "library.json"), encoding="utf-8"))
    if lib.get("version") != 1:
        raise SystemExit("library version is not 1")
    movies, shows = lib["movies"], lib["shows"]

    paths = [f["path"] for m in movies for f in m["files"]]
    paths += [e["path"] for s in shows for se in s["seasons"] for e in se["episodes"]]
    for pth in paths:
        full = os.path.join(site, "media", *pth.split("/"))
        os.makedirs(os.path.dirname(full), exist_ok=True)
        with open(full, "w") as fh:
            fh.write("x")

    port = free_port()
    base = "http://127.0.0.1:%d" % port
    hotspot = "http://localhost:%d" % port
    srv = subprocess.Popen([sys.executable, "-I", "-m", "http.server", str(port), "--bind", "127.0.0.1",
                            "--directory", site], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    try:
        deadline = time.time() + 15
        while True:
            try:
                urllib.request.urlopen(base + "/data/library.json", timeout=2).read()
                break
            except Exception:
                if time.time() > deadline:
                    print("sample server did not start")
                    return 2
                time.sleep(0.2)
        print("library: %s ; %d movies, %d shows, %d episodes ; plist actions: %d ; server %s" % (
            os.path.join(site, "data", "library.json"), len(movies), len(shows),
            sum(len(se["episodes"]) for s in shows for se in s["seasons"]), len(actions), base))

        def run(answers, **kw):
            rt = Runtime(actions, kw.pop("base", base), kw.pop("hotspot", hotspot), answers, **kw)
            rt.run()
            return rt

        bug, lion, peab = find(movies, "Bug's"), find(movies, "Lion"), find(movies, "Peabody")
        bluey, titans = find(shows, "Bluey"), find(shows, "Teen Titans")
        p1080 = find(peab["files"], "1080p", "path")
        m_lines = [movie_line(i + 1, m) for i, m in enumerate(movies)]
        s_lines = [show_line(i + 1, s) for i, s in enumerate(shows)]
        mi = lambda m: movies.index(m)
        si = lambda s: shows.index(s)

        print("1 movies list, details, Play")
        rt = run(["Movies", "Peabody", PLAY_ITEM])
        check(rt.error is None, "no runtime error", repr(rt.error))
        check(rt.answers == [], "every scripted answer was used", repr(rt.answers))
        main_prompt = prompts(rt, "menu")[0]
        check(main_prompt[0] == "KidsMedia\nBox address: " + base, "main menu prompt shows the box address", main_prompt[0])
        check(main_prompt[1] == ["Movies", "TV Shows", "Search", "Random movie", "Use hotspot address"], "main menu items")
        check(prompts(rt, "list")[0][1] == m_lines, "movie lines match the oracle", repr(prompts(rt, "list")[0][1]))
        det = prompts(rt, "menu")[1]
        first = peab["files"][0]  # the shortcut shows the first file
        check(det[0] == "%s %s %s\n%s" % (head(peab), MID, runtime_text(first["durationMin"]), quality_text(first)),
              "detail text", det[0])
        check(det[1] == [PLAY_ITEM, "Back"], "detail menu items")
        check_play(rt, base, first["path"], "movie")
        third = sorted({a["WFWorkflowActionIdentifier"] for a in actions
                        if not a["WFWorkflowActionIdentifier"].startswith("is.workflow.actions.")})
        check(third == [], "every action is a built-in Shortcuts action, so no other app is needed", repr(third))
        check(b"AppIntentDescriptor" not in open(xml_path, "rb").read(), "the file holds no App Intent action or app bundle id")

        print("2 Back returns to the list; short runtime; null year")
        rt = run(["Movies", "Bug's", "Back", "Lion", PLAY_ITEM])
        check(rt.error is None and rt.answers == [], "no runtime error", repr(rt.error))
        lists = prompts(rt, "list")
        check(len(lists) == 2 and lists[0][1] == lists[1][1], "the list shows again after Back")
        bf, lf = bug["files"][0], lion["files"][0]
        check(bug.get("year") is None, "fixture has a movie with no year")
        d0, d1 = prompts(rt, "menu")[1][0], prompts(rt, "menu")[2][0]
        check(d0 == "%s %s %s\n%s" % (head(bug), MID, runtime_text(bf["durationMin"]), quality_text(bf)), "detail without a year", d0)
        check(d1 == "%s %s %s\n%s" % (head(lion), MID, runtime_text(lf["durationMin"]), quality_text(lf)), "detail after Back", d1)
        check_play(rt, base, lf["path"], "lion")

        print("3 TV Shows to season to episode, Back, Play")
        s2 = find(bluey["seasons"], "Season 2", "name")
        e_bob, e_dance = find(s2["episodes"], "Bob"), find(s2["episodes"], "Dance")
        rt = run(["TV Shows", "Bluey", "Season 2", "Bob", "Back", "Dance", PLAY_ITEM])
        check(rt.error is None and rt.answers == [], "no runtime error", repr(rt.error))
        lists = prompts(rt, "list")
        check(lists[0][1] == s_lines, "show lines match the oracle", repr(lists[0][1]))
        check(lists[1][1] == [season_line(i + 1, se) for i, se in enumerate(bluey["seasons"])], "season lines", repr(lists[1][1]))
        check(lists[2][1] == [episode_line(i + 1, s2, e) for i, e in enumerate(s2["episodes"])], "episode lines", repr(lists[2][1]))
        check(lists[2][0] == "Bluey %s Season 2" % MID, "episode list prompt", lists[2][0])
        bob_i = s2["episodes"].index(e_bob) + 1
        check(prompts(rt, "menu")[1][0] == "Bluey %s Season 2\n%s\n%s" % (
            MID, episode_line(bob_i, s2, e_bob).split(" %s " % MID, 1)[1], quality_text(e_bob)), "episode detail text",
              prompts(rt, "menu")[1][0])
        check_play(rt, base, e_dance["path"], "episode")

        print("4 combined episodes, null season, null episode, season 0, two-digit numbers")
        combined = [(s, se, e) for s in shows for se in s["seasons"] for e in se["episodes"] if e.get("episodeEnd")]
        check(len(combined) >= 1, "fixture has a combined-episode file (episodeEnd)")
        for s, se, e in combined:
            rt = run(["TV Shows", si(s) + 1, s["seasons"].index(se) + 1, se["episodes"].index(e) + 1, PLAY_ITEM])
            line = prompts(rt, "list")[2][1][se["episodes"].index(e)]
            want = "S%02dE%02d-E%02d" % (se["number"], e["episode"], e["episodeEnd"]) if se.get("number") is not None else \
                "E%02d-E%02d" % (e["episode"], e["episodeEnd"])
            check(want in line, "combined label %s" % want, line)
            check(line == episode_line(se["episodes"].index(e) + 1, se, e), "combined line equals the oracle", line)
            check_play(rt, base, e["path"], "combined " + want)
        sp = find(titans["seasons"], "Specials", "name")
        ex = find(titans["seasons"], "Extras", "name")
        rt = run(["TV Shows", "Teen Titans", "Extras", 1, PLAY_ITEM])
        lists = prompts(rt, "list")
        ti = si(titans)
        check(lists[0][1][ti] == show_line(ti + 1, titans), "show line with seasons and episodes", lists[0][1][ti])
        check(lists[1][1] == [season_line(i + 1, se) for i, se in enumerate(titans["seasons"])], "season lines", repr(lists[1][1]))
        for i, se in enumerate(titans["seasons"]):
            if len(se["episodes"]) == 1:
                check(lists[1][1][i].endswith("1 episode"), "singular episode", lists[1][1][i])
        check(lists[2][1] == [episode_line(i + 1, ex, e) for i, e in enumerate(ex["episodes"])], "labels in the null-number season", repr(lists[2][1]))
        for i, e in enumerate(ex["episodes"]):
            if e.get("episode") is None:
                check(re.fullmatch(r"\d+ %s [^%s]+ %s \d+ min" % (MID, MID, MID), lists[2][1][i]) is not None,
                      "no label for a null episode number", lists[2][1][i])
        check_play(rt, base, ex["episodes"][0]["path"], "extras")
        rt = run(["TV Shows", "Teen Titans", "Specials", 1, PLAY_ITEM])
        check(rt.error is None, "no runtime error", repr(rt.error))
        check(prompts(rt, "list")[2][1] == [episode_line(i + 1, sp, e) for i, e in enumerate(sp["episodes"])], "season 0 labels", repr(prompts(rt, "list")[2][1]))
        check(re.match(r"1 %s S00E\d\d " % MID, prompts(rt, "list")[2][1][0]) is not None, "S00 padding", prompts(rt, "list")[2][1][0])
        hq = [e for e in sp["episodes"] if e["bitrateMbps"] > 12]
        if hq:
            check("High quality file (%s Mbps), may stutter on Wi-Fi." % fmtnum(hq[0]["bitrateMbps"]) in prompts(rt, "menu")[1][0], "high quality note on an episode")
        wide = [(s, se, e) for s in shows for se in s["seasons"] for e in se["episodes"] if (e.get("episode") or 0) >= 10]
        if wide:
            s, se, e = wide[0]
            rt = run(["TV Shows", si(s) + 1, s["seasons"].index(se) + 1, se["episodes"].index(e) + 1, PLAY_ITEM])
            line = prompts(rt, "list")[2][1][se["episodes"].index(e)]
            check(line == episode_line(se["episodes"].index(e) + 1, se, e), "two-digit episode label", line)

        print("5 search")
        rt = run(["Search", "SHERMAN", "Peabody", PLAY_ITEM])
        check(rt.error is None, "no runtime error", repr(rt.error))
        check(prompts(rt, "list")[0][1] == [m_lines[mi(peab)]], "case-insensitive title match", repr(prompts(rt, "list")[0][1]))
        check_play(rt, base, first["path"], "search movie")
        if peab.get("year"):
            rt = run(["Search", str(peab["year"]), "Peabody", PLAY_ITEM])
            check(prompts(rt, "list")[0][1] == [m_lines[mi(peab)]], "search matches the year", repr(prompts(rt, "list")[0][1]))
        t_s1 = find(titans["seasons"], "Season 1", "name")
        rt = run(["Search", "titans", "Teen", "Season 1", "Sisters", PLAY_ITEM])
        check(rt.error is None and rt.answers == [], "search into a show runs to Play", repr(rt.error))
        check(prompts(rt, "list")[0][1] == [s_lines[si(titans)]], "search finds the show", repr(prompts(rt, "list")[0][1]))
        check_play(rt, base, find(t_s1["episodes"], "Sisters")["path"], "search show")
        rt = run(["Search", "zzz"])
        check(rt.error is None and len(rt.alerts) == 1 and "zzz" in rt.alerts[0][1], "no match gives an alert", repr(rt.alerts))
        rt = run(["Search", "seasons"])
        check(len(rt.alerts) == 1, "text in the counts field does not match", repr(rt.alerts))
        if lion.get("year"):
            rt = run(["Search", "(%d)" % lion["year"], "Lion", "Back", "Lion", PLAY_ITEM])
            check(prompts(rt, "list")[0][1] == [m_lines[mi(lion)]], "regex characters in the query are neutral", repr(prompts(rt, "list")[0][1]))
        rt = run(["Search", "e", 1, PLAY_ITEM])
        want = [m_lines[i] for i, m in enumerate(movies) if "e" in head(m).lower()]
        want += [s_lines[i] for i, s in enumerate(shows) if "e" in s["title"].lower()]
        check(prompts(rt, "list")[0][1] == want, "movies first, then shows, in library order", repr(prompts(rt, "list")[0][1]))
        rt = run(["Search", "", 1, PLAY_ITEM])
        check(prompts(rt, "list")[0][1] == m_lines + s_lines, "an empty query lists everything", repr(prompts(rt, "list")[0][1]))

        print("6 random movie")
        rt = run(["Random movie", "Back", PLAY_ITEM])
        check(rt.error is None and rt.answers == [], "random runs to Play", repr(rt.error))
        check(len(prompts(rt, "menu")) == 3, "two detail menus after the main menu")
        got = parse_link(rt.opened[0], base) if len(rt.opened) == 1 else None
        check(got is not None and any(got[0] == enc_path(m["files"][0]["path"]) for m in movies),
              "the random movie played is one of the movies", repr(rt.opened))
        if got is not None:
            check_play(rt, base, [m["files"][0]["path"] for m in movies if enc_path(m["files"][0]["path"]) == got[0]][0],
                       "random")

        print("7 hotspot address")
        rt = run(["Use hotspot address", "Movies", "Lion", PLAY_ITEM])
        check(rt.error is None and rt.answers == [], "hotspot choice then Movies runs to Play", repr(rt.error))
        mm = prompts(rt, "menu")
        check(mm[0][0].endswith(base) and mm[1][0].endswith(hotspot), "second main menu shows the hotspot address", repr([mm[0][0], mm[1][0]]))
        check_play(rt, hotspot, lf["path"], "hotspot")

        print("8 failure paths")
        rt = run(["Movies"], fetch=lambda url: b'{"version": 2, "movies": [], "shows": []}')
        check(rt.error is None and len(rt.alerts) == 1 and "Is the KidsMedia box on? Try the hotspot." in rt.alerts[0][1], "wrong version gives the alert", repr(rt.alerts))
        rt = run(["Movies"], fetch=lambda url: b'{}')
        check(len(rt.alerts) == 1 and "Try the hotspot" in rt.alerts[0][1], "empty object gives the alert", repr(rt.alerts))
        rt = run(["Movies"], base="http://127.0.0.1:1")
        check(isinstance(rt.error, NetError), "an unreachable box stops with a transport error (Shortcuts shows its own banner)", repr(rt.error))

        print("9 lenient URL Encode (worst case for the action's character set)")
        awkward = [p for p in paths if re.search(r"[#,&'+?]", p)]
        check(len(awkward) >= 2, "fixture has paths with # , & ' + or ?", repr(awkward))
        for m in movies:
            if re.search(r"[#,&'+?]", m["files"][0]["path"]):
                rt = run(["Movies", mi(m) + 1, PLAY_ITEM], enc="lenient")
                check(rt.error is None, "no runtime error", repr(rt.error))
                check_play(rt, base, m["files"][0]["path"], "lenient movie " + m["title"])
        for s in shows:
            for se in s["seasons"]:
                for e in se["episodes"]:
                    if re.search(r"[#,&'+?]", e["path"]):
                        rt = run(["TV Shows", si(s) + 1, s["seasons"].index(se) + 1, se["episodes"].index(e) + 1, PLAY_ITEM], enc="lenient")
                        check(rt.error is None, "no runtime error", repr(rt.error))
                        check_play(rt, base, e["path"], "lenient episode " + e["title"])

        print("10 the play link: the XML, hand-written literal links for known titles, the exact link on the default address")
        raw = open(xml_path, "rb").read()
        check(b"infuse" not in raw.lower(), "the unsigned XML holds no 'infuse' string in any case")
        opens = [a["WFWorkflowActionParameters"] for a in actions if a["WFWorkflowActionIdentifier"] == "is.workflow.actions.openurl"]
        texts = {a["WFWorkflowActionParameters"].get("UUID"): a["WFWorkflowActionParameters"] for a in actions
                 if a["WFWorkflowActionIdentifier"] == "is.workflow.actions.gettext"}
        check(len(opens) >= 1, "the Shortcut has Open URL actions, one per Play", str(len(opens)))
        for k, p in enumerate(opens):
            src = p["WFInput"]["Value"].get("OutputUUID")
            t = texts.get(src, {}).get("WFTextActionText", {})
            s = t.get("Value", {}).get("string") if isinstance(t, dict) else None
            check(s == "\ufffc/#/play/\ufffc" + link_params(), "Open URL %d opens a Text of the form <Base>/#/play/<path>[params]" % (k + 1), repr(s))

        def play_answers(path):
            for i, m in enumerate(movies):
                if m["files"][0]["path"] == path:
                    return ["Movies", i + 1, PLAY_ITEM]
            for i, s in enumerate(shows):
                for j, se in enumerate(s["seasons"]):
                    for k, e in enumerate(se["episodes"]):
                        if e["path"] == path:
                            return ["TV Shows", i + 1, j + 1, k + 1, PLAY_ITEM]
            return None

        check(play_answers(LITERALS[0][0]) is not None, "fixture has the title with spaces, ( ), & and ' in one path", LITERALS[0][0])
        hits = 0
        for lit_path, lit_enc in LITERALS:
            ans = play_answers(lit_path)
            if ans is None:
                continue
            hits += 1
            rt = run(ans)
            check(rt.error is None and rt.answers == [], "literal: %s runs to Play" % lit_path, repr(rt.error))
            check(rt.opened == [base + "/#/play/" + lit_enc + link_params()], "literal: the link for %s" % lit_path, repr(rt.opened))
        check(hits >= 5, "at least five of the known titles are in this library", str(hits))
        lib_bytes = open(os.path.join(site, "data", "library.json"), "rb").read()
        kid, hot = "http://kidsmedia.local", "http://10.42.0.1"
        if first["path"] in dict(LITERALS):
            want = kid + "/#/play/" + dict(LITERALS)[first["path"]] + link_params()
            rt = run(["Movies", mi(peab) + 1, PLAY_ITEM], base=kid, fetch=lambda url: lib_bytes)
            check(rt.opened == [want], "the link on http://kidsmedia.local is exactly the hand-written one", repr(rt.opened))
            print("  link on the default address for %s:\n  %s" % (head(peab), rt.opened[0] if rt.opened else None))
            rt = run(["Use hotspot address", "Movies", mi(peab) + 1, PLAY_ITEM], base=kid, hotspot=hot, fetch=lambda url: lib_bytes)
            check(rt.opened == [hot + want[len(kid):]], "after Use hotspot address the link starts with the hotspot address", repr(rt.opened))

        print("11 sweep: every movie and every season in the library")
        for i, m in enumerate(movies):
            f = m["files"][0]
            rt = run(["Movies", i + 1, PLAY_ITEM])
            if check(rt.error is None and rt.answers == [], "movie %d runs to Play" % (i + 1), repr(rt.error)):
                det = prompts(rt, "menu")[1][0]
                check(det == "%s %s %s\n%s" % (head(m), MID, runtime_text(f["durationMin"]), quality_text(f)), "movie %d detail" % (i + 1), det)
                check_play(rt, base, f["path"], "movie %d" % (i + 1))
        for i, s in enumerate(shows):
            for j, se in enumerate(s["seasons"]):
                rt = run(["TV Shows", i + 1, j + 1, 1, PLAY_ITEM])
                tag = "show %d season %d" % (i + 1, j + 1)
                if check(rt.error is None and rt.answers == [], tag + " runs to Play", repr(rt.error)):
                    lists = prompts(rt, "list")
                    check(lists[0][1] == s_lines, tag + " show lines", repr(lists[0][1]))
                    check(lists[1][1] == [season_line(k + 1, x) for k, x in enumerate(s["seasons"])], tag + " season lines", repr(lists[1][1]))
                    check(lists[2][1] == [episode_line(k + 1, se, e) for k, e in enumerate(se["episodes"])], tag + " episode lines", repr(lists[2][1]))
                    check_play(rt, base, se["episodes"][0]["path"], tag)
    finally:
        srv.terminate()
        try:
            srv.wait(5)
        except Exception:
            srv.kill()
    secure_setup_checks()
    print("checks=%d failed=%d" % (RESULTS["checks"], RESULTS["fail"]))
    return 1 if RESULTS["fail"] else 0


if __name__ == "__main__":
    sys.exit(main())
