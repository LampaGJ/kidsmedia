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

The same run also checks the KidsMediaSetup Shortcut (issue #54), whatever XML was passed above:
../KidsMediaSetup.xml and its signed .shortcut. The name is one word, so the file name, the name inside the plist and the
name in the page's call cannot differ. That Shortcut has two ways to run. The /secure page runs it with a text input
(ping, profile, settings or trust): the Shortcut copies the input into a Text (the variable Mode), and each of those four
modes tests Mode, does one thing and ends in Stop and Output, with no alert. Run by hand with no input, or with any other
text, it guides a grown-up through installing the CA profile and then asks the box's https trust address. It needs no
server here: every request is answered by a function in this file, and nothing ever contacts kidsmedia.local. The checks
cover the name and files, the URLs the plist may hold, that no other app (the Console app) is needed, that the Shortcut
Input is read in one place only, the four modes (each tested first, each ending in an output, none showing anything), the
parameters Shortcuts needs on every action (no empty parameter, no variable in a compare field, string tests only on a Text
copy, no variable read before it is set, only the keys the known-good exports show), the alert words, the menu and Wait to
Return structure, the runs for each input (a strict model of "Please choose a value for each parameter in this action.")
and for a trusted, an empty, an untrusted and an unreachable box, a match of the XML with what gen_secure_setup.py writes
(UUIDs aside), and the signed file.

The trust text also asks the device what it is (Get Device Details, once, in the trust mode only): a Mac opens Keychain
Access with Open App, and anything else takes the Settings path as before. The checks cover the one Get Device Details, the
Text copy of its answer, DeviceKind and the two Contains tests that set it, the one If on DeviceKind (Is, against the literal
Mac) with its Mac branch (Open App on Keychain Access, nothing else) and its Otherwise branch (the Settings Open URL the trust
mode always had), the return path both branches share, and runs on a Mac, an iPad, an iPhone and a device that says nothing
useful. The runtime answers Get Device Details with "iPad" unless a run says otherwise, so every older run is an iPad run.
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
    def __init__(self, actions, base, hotspot, answers, enc="strict", fetch=None, seed=7, shortcut_input=None,
                 strict_tests=False, device_model="iPad"):
        self.A = actions
        # What Get Device Details (Device Model) answers. It is "iPad" unless a run says otherwise, so every run written before
        # the device gate is a run on an iPad. device_reads counts how many times the Shortcut asked.
        self.device_model = device_model
        self.device_reads = 0
        # strict_tests models the run-time error "Please choose a value for each parameter in this action.": a string test
        # on a dictionary raises it (measured on macOS, REPLY_CONTRACT.md:23); a string test on no value is modelled the same
        # way, the safe side, because nothing shows that Shortcuts accepts it. Off for KidsMedia, on for KidsMediaSetup.
        self.strict_tests = strict_tests
        self.base = base
        self.hotspot = hotspot
        self.answers = list(answers)
        self.enc = enc
        self.fetch = fetch
        self.shortcut_input = shortcut_input  # the text a caller sends as the Shortcut Input; None is no input
        self.output = None  # what Stop and Output gave back to the caller (the page reads it as ?result=)
        self.vars = {}
        self.outs = {}
        self.frames = []
        self.ui_log = []
        self.alerts = []
        self.opened = []
        self.error = None
        self.timeline = []  # every menu choice, alert, open, wait, request and output, in the order they happen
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
        elif typ == "ExtensionInput":  # Shortcut Input
            v = self.shortcut_input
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
        if code in (4, 5, 8, 99, 999):
            if self.strict_tests and (inp is None or isinstance(inp, (dict, list))):
                raise Halt("Please choose a value for each parameter in this action. (a string test on %s)"
                           % ("no value" if inp is None else type(inp).__name__))
            a = render(inp)
            b = render(self.val(p["WFConditionalActionString"]))
            # Contains (99) and Does Not Contain (999) ignore case, as the Shortcuts text tests do
            return {4: a == b, 5: a != b, 8: a.startswith(b), 99: b.lower() in a.lower(), 999: b.lower() not in a.lower()}[code]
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
        elif short == "output":  # Stop and Output: the run ends here and the caller gets the value
            self.output = render(self.val(p["WFOutput"]))
            self.timeline.append(("output", self.output))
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
        elif short == "getdevicedetails":
            if p.get("WFDeviceDetail") != "Device Model":
                raise Halt("only the detail Device Model is modelled, not %r" % p.get("WFDeviceDetail"))
            self.device_reads += 1
            res = self.device_model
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


# ---- KidsMediaSetup (issue #54) ---------------------------------------------------------------------------------
HERE = os.path.dirname(os.path.abspath(__file__))
SECURE_XML = os.path.normpath(os.path.join(HERE, os.pardir, "KidsMediaSetup.xml"))
SECURE_SIGNED = SECURE_XML[:-len(".xml")] + ".shortcut"
SECURE_GEN = os.path.join(HERE, "gen_secure_setup.py")
S_NAME = "KidsMediaSetup"
S_OLD_FILES = ("KidsMedia-Secure-Setup.xml", "KidsMedia-Secure-Setup.shortcut")  # the first build's file names
S_SEEN_SHORTCUT = "http://kidsmedia.local/state/v1/setup/seen?step=shortcut"
S_SEEN_TRUST = "https://kidsmedia.local/state/v1/setup/seen?step=trust"
S_PROFILE = "http://kidsmedia.local/state/v1/setup/profile"
S_PREFS_PROFILE = "prefs:root=General&path=ManagedConfigurationList/PurgatoryInstallRequested"
S_PREFS_ABOUT = "prefs:root=General&path=About"
S_ALLOWED = {S_SEEN_SHORTCUT, S_SEEN_TRUST, S_PROFILE, S_PREFS_PROFILE, S_PREFS_ABOUT}
S_SETTINGS = "com.apple.Preferences"
S_REPLY = b'{"v":1,"recorded":true}'  # what the box's state service answers to both seen calls
S_URL_RE = re.compile(r"[A-Za-z][A-Za-z0-9+.\-]*:[^\s\"'<>￼]+")
S_UUID_RE = re.compile(r"[0-9A-F]{8}-[0-9A-F]{4}-[0-9A-F]{4}-[0-9A-F]{4}-[0-9A-F]{12}")
# The contract with the /secure page, written out here by hand as an oracle: the five texts the page sends as the Shortcut
# Input (in the order they are tested), what each gives back (the page reads it as ?result=), and what each opens first.
# The certificate text (issue #84) is the odd one: it calls the box first, as ping does, then opens the profile, waits, and
# opens Keychain Access (a Mac) or the Settings profile link (any other device), waits again. The other four are unchanged.
S_MODES = ["ping", "profile", "settings", "trust", "certificate"]
S_OUT = {"ping": "pong", "profile": "profile", "settings": "settings", "trust": "trust", "certificate": "certificate"}
S_OPEN = {"ping": None, "profile": S_PROFILE, "settings": S_PREFS_PROFILE, "trust": S_PREFS_ABOUT}  # certificate: see below
S_PROMPTS = ("alert", "choosefrommenu", "ask", "showresult", "notification", "showalert")  # actions that ask or show something
# The variable each address is kept in (the ADDRESSES block), and the variable each mode opens.
S_VARS = {"Seen Shortcut URL": S_SEEN_SHORTCUT, "Seen Trust URL": S_SEEN_TRUST, "Profile URL": S_PROFILE,
          "Settings Profile Link": S_PREFS_PROFILE, "Settings About Link": S_PREFS_ABOUT}
S_MODE_VAR = {"profile": "Profile URL", "settings": "Settings Profile Link", "trust": "Settings About Link"}
S_MODE_NAME = "Mode"  # the variable that keeps the Text copy of the Shortcut Input; every mode test reads it
# The trust mode's device gate: Get Device Details (Device Model) goes into a Text kept as Device Model; DeviceKind is set from
# it (iPhone first, then Mac or iPad when the model contains that word); one If on DeviceKind picks the way in. Keychain
# Access has no URL scheme, so Open App is the only way in. Contains is WFCondition 99, Is is 4.
S_MODEL, S_KIND = "Device Model", "DeviceKind"
S_KEYCHAIN = "com.apple.keychainaccess"
S_CONTAINS = 99
# The Shortcuts Playground plugin's remix note, ended by a command name (not a URL) in the second Comment: "Remixed via
# /shortcuts-playground:remix." The URL scan below reads word:rest as a URL, so it skips this one command name.
S_REMIX_NOTE = "/shortcuts-playground:remix"
# The parameter keys each action may carry, besides UUID. Each one is written for that action by the working KidsMedia.xml or
# a golden export of the Shortcuts Playground plugin, or named by its ToolKit v78 summary (Stop and Output: WFOutput and
# WFNoOutputSurfaceBehavior; Open App: WFSelectedApp; Get Device Details: WFDeviceDetail). WFAppIdentifier is the older Open
# App key that ACTIONS.md documents.
# A GET Get Contents of URL in KidsMedia.xml carries exactly WFURL, WFHTTPMethod and ShowHeaders. The header, body, JSON and
# Advanced keys the golden exports show are written when the author adds headers or a body; a plain GET needs none of them.
S_KEYS = {
    "comment": {"WFCommentActionText"},
    "url": {"WFURLActionURL"},
    "setvariable": {"WFVariableName", "WFInput"},
    "gettext": {"WFTextActionText"},
    "downloadurl": {"WFURL", "WFHTTPMethod", "ShowHeaders"},
    "openurl": {"WFInput"},
    "alert": {"WFAlertActionTitle", "WFAlertActionMessage", "WFAlertActionCancelButtonShown"},
    "waittoreturn": set(),
    "openapp": {"WFSelectedApp", "WFAppIdentifier"},
    "getdevicedetails": {"WFDeviceDetail"},
    "output": {"WFOutput", "WFNoOutputSurfaceBehavior"},
    "conditional": {"GroupingIdentifier", "WFControlFlowMode", "WFCondition", "WFConditionalActionString", "WFInput"},
    "choosefrommenu": {"GroupingIdentifier", "WFControlFlowMode", "WFMenuPrompt", "WFMenuItems", "WFMenuItemTitle"},
}
S_NO_OUTPUT = ("Respond", "Do Nothing", "Copy to Clipboard")  # the raw ids of WFNoOutputSurfaceBehavior (ToolKit v78)
# The top-level keys of the stopthemadness spike's STM Classify, which ran from a URL with text input on a phone and a Mac.
S_TOP = {"WFWorkflowActions", "WFWorkflowClientVersion", "WFWorkflowHasOutputFallback", "WFWorkflowHasShortcutInputVariables",
         "WFWorkflowIcon", "WFWorkflowImportQuestions", "WFWorkflowInputContentItemClasses", "WFWorkflowMinimumClientVersion",
         "WFWorkflowMinimumClientVersionString", "WFWorkflowName", "WFWorkflowOutputContentItemClasses", "WFWorkflowTypes"}
# The words the grown-up reads, written out here by hand. The steps and the two "secure mode is on" lines are the
# owner's wording from issue #54; the menu, the hints and the Check path's "not on yet" line are the builder's.
S_MENU = ["Set up secure mode", "Check secure mode"]
S_MENU_PROMPT = ("KidsMediaSetup\n\nThis lets your iPad trust the KidsMedia box. It takes 3 steps. "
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


def s_values(x, key):
    """Every value stored under the key, anywhere in the plist."""
    if isinstance(x, dict):
        for k, v in x.items():
            if k == key:
                yield v
            yield from s_values(v, key)
    elif isinstance(x, list):
        for v in x:
            yield from s_values(v, key)


def s_var_reads(x):
    """The name of every named variable a parameter reads."""
    if isinstance(x, dict):
        if x.get("Type") == "Variable" and "VariableName" in x:
            yield x["VariableName"]
        for v in x.values():
            yield from s_var_reads(v)
    elif isinstance(x, list):
        for v in x:
            yield from s_var_reads(v)


def s_empties(x, path=""):
    """The place of every empty value: an empty string, list or dictionary, a missing value, or a token string with no text.
    Shortcuts stops with "Please choose a value for each parameter in this action." for an empty parameter."""
    if x is None or (isinstance(x, (str, list, dict)) and len(x) == 0):
        yield path or "/"
    elif isinstance(x, dict):
        if "attachmentsByRange" in x and x.get("string") == "":
            yield path + "/string"
        for k, v in x.items():
            yield from s_empties(v, path + "/" + str(k))
    elif isinstance(x, list):
        for i, v in enumerate(x):
            yield from s_empties(v, path + "[%d]" % i)


def s_uuid_normalized(doc):
    """The plist as JSON with each UUID replaced by the order it first appears in, so two builds can be compared."""
    seen = {}
    return S_UUID_RE.sub(lambda m: seen.setdefault(m.group(0), "U%d" % len(seen)),
                         json.dumps(doc, sort_keys=True, ensure_ascii=False))


def s_dig(x, *path):
    """x[path[0]][path[1]]... or None when a step is missing, so a broken file fails a check instead of crashing."""
    for k in path:
        x = x.get(k) if isinstance(x, dict) else None
    return x


def s_reads_mode(inp):
    """True when an If's input is the variable Mode, inside the Type=Variable wrapper the validator wants."""
    return (s_dig(inp, "Type") == "Variable" and s_dig(inp, "Variable", "WFSerializationType") == "WFTextTokenAttachment"
            and s_dig(inp, "Variable", "Value") == {"Type": "Variable", "VariableName": S_MODE_NAME})


def s_get_var(p):
    """The name of the variable a Get Contents of URL action fetches, when the URL is only that variable."""
    return s_dig(p, "WFURL", "Value", "attachmentsByRange", "{0, 1}", "VariableName")


def secure_setup_checks():
    print("12 KidsMediaSetup: name, files, URLs, no other app, the Text copy of the input, text modes, parameters, "
          "structure, signed file")
    if not check(os.path.isfile(SECURE_XML), "the unsigned XML exists", SECURE_XML):
        return
    raw = open(SECURE_XML, "rb").read()
    doc = plistlib.loads(raw)
    actions = doc["WFWorkflowActions"]
    idents = [a["WFWorkflowActionIdentifier"] for a in actions]
    prm = [a["WFWorkflowActionParameters"] for a in actions]
    P = "is.workflow.actions."
    CMT, COND, OUTP, OPEN, URLA = P + "comment", P + "conditional", P + "output", P + "openurl", P + "url"
    SETV, TXT, DL, MENU = P + "setvariable", P + "gettext", P + "downloadurl", P + "choosefrommenu"
    SHOW = {P + "alert", MENU, P + "waittoreturn", P + "openapp"}
    GETDEV, OPENAPP = P + "getdevicedetails", P + "openapp"

    # -- the name: one word, the same in the plist, the file names and the page's call
    check(doc.get("WFWorkflowName") == S_NAME, "the Shortcut is named exactly " + S_NAME, repr(doc.get("WFWorkflowName")))
    check(re.fullmatch(r"[A-Za-z0-9]+", S_NAME) is not None and urllib.parse.quote(S_NAME, safe="") == S_NAME,
          "the name is one word of letters and digits: no space, hyphen or plus, so no file-name rule and no URL "
          "encoding can make the page's name differ from the Shortcut's name")
    check(os.path.basename(SECURE_XML) == S_NAME + ".xml" and os.path.basename(SECURE_SIGNED) == S_NAME + ".shortcut",
          "the files are named after the Shortcut: iOS names an imported Shortcut after its file name")
    stale = [f for f in S_OLD_FILES if os.path.exists(os.path.join(os.path.dirname(SECURE_XML), f))]
    check(stale == [], "the first build's hyphenated files are gone", repr(stale))
    check(b"Secure Setup" not in raw and b"Secure-Setup" not in raw, "the old name appears nowhere in the plist")
    icon = doc.get("WFWorkflowIcon", {})
    check(isinstance(icon.get("WFWorkflowIconGlyphNumber"), int) and isinstance(icon.get("WFWorkflowIconStartColor"), int),
          "the icon glyph and colour are set", repr(icon))
    check(idents[:2] == [CMT, CMT] and (prm[1].get("WFCommentActionText") or "").startswith(
        "Shortcuts generated by Shortcuts Playground. May contain mistakes."),
          "the first two actions are Comments and the second carries the generated-by line")
    check((prm[1].get("WFCommentActionText") or "").endswith("Remixed via " + S_REMIX_NOTE + ".")
          and S_REMIX_NOTE not in "".join(s for i, p in enumerate(prm) if i != 1 for s in s_strings(p)),
          "the second Comment ends with the plugin's remix note, and that command name appears nowhere else")
    other = sorted({i for i in idents if not i.startswith(P)})
    check(other == [] and b"com.alexhay" not in raw and b"AppIntentDescriptor" not in raw,
          "every action is a built-in Shortcuts action: no Console or other app is needed", repr(other))
    check(plistlib.loads(plistlib.dumps(doc, fmt=plistlib.FMT_BINARY)) == doc
          and plistlib.dumps(doc, fmt=plistlib.FMT_XML, sort_keys=True) == raw,
          "the plist round-trips (XML to binary and back) and the file is the plist writer's own XML")
    check(doc.get("WFWorkflowInputContentItemClasses") == ["WFStringContentItem"]
          and doc.get("WFWorkflowOutputContentItemClasses") == ["WFStringContentItem"]
          and doc.get("WFWorkflowHasShortcutInputVariables") is True and doc.get("WFWorkflowTypes") == [],
          "it takes text, gives text back, says it reads the Shortcut Input, and is not offered in the Share Sheet")
    check(set(doc) == S_TOP, "the top-level keys are exactly those of the spike's STM Classify, which ran from a URL with "
          "text input on a phone: no no-input behaviour and no other extra", repr(sorted(set(doc) ^ S_TOP)))

    # -- URLs: only the three kidsmedia.local state URLs and the two prefs: links; no key; no callbacks
    found = {}
    for s in s_strings(doc):
        for m in S_URL_RE.finditer(s.replace(S_REMIX_NOTE, "")):
            u = m.group(0).rstrip(".,;:)")
            found[u] = found.get(u, 0) + 1
    check(set(found) == S_ALLOWED,
          "the plist holds exactly these five URLs: seen?step=shortcut (http), seen?step=trust (https), the profile "
          "(http) and the two prefs: links", repr(sorted(set(found) ^ S_ALLOWED)))
    check(not re.search(rb"PRIVATE KEY|BEGIN CERTIFICATE|BEGIN RSA|BEGIN EC", raw), "no private key or certificate text in the file")
    check(b"shortcuts://" not in raw and b"x-callback" not in raw and b"x-error" not in raw,
          "no callback links: the page calls the Shortcut, the Shortcut never calls anything back")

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
            groups.setdefault(p["GroupingIdentifier"], []).append((p.get("WFControlFlowMode"), i))

    def shape(mem):
        modes = [m for m, _ in mem]
        return modes[0] == 0 and modes[-1] == 2 and modes.count(0) == 1 and modes.count(2) == 1
    check(len(groups) == 16 and all(shape(m) for m in groups.values()),
          "sixteen groups (3 menus, 13 Ifs: five mode tests, six device tests, two tests of the reply), each with one start "
          "and one end in order", repr(len(groups)))
    menus = {}
    for mem in groups.values():
        if idents[mem[0][1]] == MENU:
            st = prm[mem[0][1]]
            pr = st.get("WFMenuPrompt") if isinstance(st.get("WFMenuPrompt"), str) else repr(st.get("WFMenuPrompt"))
            menus[pr] = (st.get("WFMenuItems"), [prm[i].get("WFMenuItemTitle") for m, i in mem if m == 1])
    check(len(menus) == 3 and all(items == cases for items, cases in menus.values()),
          "three menus, and each one's cases match its items", repr(menus))
    check(menus.get(S_MENU_PROMPT, ([], []))[0] == S_MENU, "the main menu offers Set up secure mode and Check secure mode")
    check(menus.get(S_STEP2, ([], []))[0] == [S_DEEP2, S_PLAIN], "step 2 is a menu: the profile page link, or Open Settings")
    check(menus.get(S_STEP3, ([], []))[0] == [S_DEEP3, S_PLAIN], "step 3 is a menu: the About page link, or Open Settings")

    # -- the Text copy of the Shortcut Input: the only place it is read
    starts = [i for i, (x, p) in enumerate(zip(idents, prm)) if x == COND and p.get("WFControlFlowMode") == 0]
    mode_ifs = [i for i in starts if s_reads_mode(prm[i].get("WFInput"))]
    readers = [i for i, p in enumerate(prm) if "ExtensionInput" in list(s_values(p, "Type"))]
    ti = readers[0] if len(readers) == 1 else -1
    want_copy = {"Value": {"string": "￼", "attachmentsByRange": {"{0, 1}": {"Type": "ExtensionInput"}}},
                 "WFSerializationType": "WFTextTokenString"}
    check(len(readers) == 1 and idents[ti] == TXT and prm[ti].get("WFTextActionText") == want_copy,
          "the Shortcut Input is read in one place only: a Text that holds nothing else", repr(readers))
    check(ti >= 2 and bool(mode_ifs) and ti < mode_ifs[0] and idents[ti + 1] == SETV
          and prm[ti + 1].get("WFVariableName") == S_MODE_NAME
          and s_dig(prm[ti + 1], "WFInput", "Value", "OutputUUID") == prm[ti].get("UUID")
          and s_dig(prm[ti + 1], "WFInput", "WFSerializationType") == "WFTextTokenAttachment",
          "Set Variable keeps that Text as Mode, straight after it and before every test")

    # -- the five text modes: tested first, each ends in Stop and Output, none shows anything
    check([(prm[i].get("WFCondition"), prm[i].get("WFConditionalActionString")) for i in mode_ifs] == [(4, m) for m in S_MODES],
          "five Ifs test the variable Mode with Is (code 4) against ping, profile, settings, trust and certificate, in that "
          "order", repr([(prm[i].get("WFCondition"), prm[i].get("WFConditionalActionString")) for i in mode_ifs]))
    check(bool(mode_ifs) and set(idents[:mode_ifs[0]]) <= {CMT, URLA, SETV, TXT},
          "only Comments, the Mode Text, address URLs and Set Variable come before the ping test: nothing is shown, "
          "opened or requested first")

    def end_of(i):
        return groups[prm[i]["GroupingIdentifier"]][-1][1]
    last_mode_end = max((end_of(i) for i in mode_ifs), default=-1)
    # The Open App on Keychain Access is the Mac branch of trust and of certificate: allowed inside the modes, checked below.
    # The certificate mode (the last) is the one mode that waits, so its range is left out of this check and held to its own
    # exact body below.
    cert_if = mode_ifs[4] if len(mode_ifs) == 5 else -1
    cert_range = range(cert_if, end_of(cert_if) + 1) if cert_if >= 0 else range(0)
    first_show = min((i for i, x in enumerate(idents) if x in SHOW and i not in cert_range
                      and s_dig(prm[i], "WFSelectedApp", "BundleIdentifier") != S_KEYCHAIN), default=len(idents))
    check(bool(mode_ifs) and last_mode_end < first_show,
          "no alert, menu, Wait to Return or Open App comes before the five modes have been tested, or inside the first four, "
          "except the one Open App on Keychain Access in the trust mode's Mac branch; the certificate mode waits by design "
          "(its body is checked below)")
    bodies = {}
    for m, i in zip(S_MODES, mode_ifs):
        bodies[m] = ([idents[j].replace(P, "") for j in range(i + 1, end_of(i))]
                     if len(groups[prm[i]["GroupingIdentifier"]]) == 2 else None)
    # The trust mode asks the device first: a block that reads and keeps the model and sets DeviceKind to iPhone, two Ifs on the
    # model (each a Text of one word kept as DeviceKind), then one If on DeviceKind (Open App, Otherwise Open URL).
    dev_block = ["comment", "getdevicedetails", "gettext", "setvariable", "gettext", "setvariable"]
    dev_test = ["comment", "conditional", "gettext", "setvariable", "conditional"]
    dev_branch = ["comment", "conditional", "openapp", "conditional", "openurl", "conditional"]
    # The certificate mode: the request first (as ping), Open URL on the profile, Wait to Return, the same device block, then
    # one If on DeviceKind whose two branches each end in a Wait to Return (Open App on Keychain Access, Otherwise Open URL on
    # the Settings profile link), then Stop and Output. Two of its three Waits run on any one device.
    cert_branch = ["comment", "conditional", "openapp", "waittoreturn", "conditional", "openurl", "waittoreturn", "conditional"]
    want_bodies = {"ping": ["downloadurl", "output"],
                   "profile": ["openurl", "downloadurl", "output"],
                   "settings": ["openurl", "downloadurl", "output"],
                   "trust": dev_block + dev_test * 2 + dev_branch + ["downloadurl", "downloadurl", "output"],
                   "certificate": ["downloadurl", "openurl", "waittoreturn"] + dev_block + dev_test * 2 + cert_branch + ["output"]}
    check(bodies == want_bodies, "each mode does only this: ping a request and Stop and Output; profile and settings Open "
          "URL, a request and Stop and Output; trust asks the device what it is (Get Device Details, a Text, DeviceKind, two "
          "tests of the model), then one If on DeviceKind (Open App, Otherwise Open URL), two requests and Stop and Output; "
          "certificate makes the request, opens the profile, waits, asks the device the same way, then one If on DeviceKind "
          "(Open App then a wait, Otherwise Open URL then a wait) and Stop and Output; no alert or menu, and no Otherwise "
          "branch on a mode itself", repr(bodies))
    ci = [(x, j) for j, x in enumerate(idents[cert_if + 1:end_of(cert_if)], cert_if + 1)] if cert_if >= 0 else []
    c_opens = [s_dig(prm[j], "WFInput", "Value", "VariableName") for x, j in ci if x == OPEN]
    check(c_opens == ["Profile URL", "Settings Profile Link"] and [s_get_var(prm[j]) for x, j in ci if x == DL] == ["Seen Shortcut URL"]
          and not any(idents[j] in (P + n for n in S_PROMPTS) for x, j in ci)
          and [prm[j].get("WFAppIdentifier") for x, j in ci if x == OPENAPP] == [S_KEYCHAIN],
          "the certificate mode opens the Profile URL variable, then (on any device but a Mac) the Settings Profile Link "
          "variable, never the About link, makes only the Seen Shortcut URL request (no https trust call), opens only "
          "Keychain Access as an app, and shows nothing", repr(c_opens))
    bare = [p for x, p in zip(idents, prm) if x == P + "waittoreturn"]
    check(all(set(p) == {"UUID"} for p in bare), "every Wait to Return carries no parameter but its UUID")
    tb = bodies.get("trust") or []
    first_dl = tb.index("downloadurl") if "downloadurl" in tb else -1
    last_open = max((k for k, x in enumerate(tb) if x in ("openurl", "openapp")), default=-2)
    check((bodies.get("ping") or [None])[0] == "downloadurl"
          and all((bodies.get(m) or [None])[0] == "openurl" for m in ("profile", "settings")) and 0 <= last_open < first_dl,
          "ping tells the box first; profile and settings open their page before any request; trust opens its page, on "
          "every kind of device, before any request, so a failed request cannot stop Safari, Settings or Keychain Access "
          "from opening")
    calls = {}
    for m, i in zip(S_MODES, mode_ifs):
        calls[m] = [s_get_var(prm[j]) for j in range(i + 1, end_of(i)) if idents[j] == DL]
    want_calls = {"ping": ["Seen Shortcut URL"], "profile": ["Seen Shortcut URL"], "settings": ["Seen Shortcut URL"],
                  "trust": ["Seen Shortcut URL", "Seen Trust URL"], "certificate": ["Seen Shortcut URL"]}
    check(calls == want_calls, "every mode tells the box the Shortcut ran (the Seen Shortcut URL variable), and trust then "
          "makes the https call (the Seen Trust URL variable); certificate makes the first call only", repr(calls))
    used = set(s_values(doc, "OutputUUID"))
    mode_dls = [j for i in mode_ifs for j in range(i + 1, end_of(i)) if idents[j] == DL]
    check(len(mode_dls) == 6 and all(prm[j].get("WFHTTPMethod") == "GET" and prm[j].get("UUID") not in used for j in mode_dls),
          "the six requests in the modes are GET, and nothing reads their replies", repr(len(mode_dls)))
    wired = []
    for m, i in zip(S_MODES, mode_ifs):
        o = end_of(i) - 1
        wired.append(idents[o] == OUTP and set(prm[o]) == {"UUID", "WFOutput", "WFNoOutputSurfaceBehavior"}
                     and prm[o]["WFOutput"] == S_OUT[m] and prm[o]["WFNoOutputSurfaceBehavior"] == "Do Nothing")
    check(len(wired) == 5 and all(wired),
          "the last action of each mode is Stop and Output with the word pong, profile, settings, trust or certificate as "
          "plain text (WFOutput is a text parameter) and Do Nothing when nothing takes the output", repr(wired))
    check(idents.count(OUTP) == 5, "Stop and Output appears five times, once for each mode and nowhere else")
    in_modes = [j for i in mode_ifs for j in range(i + 1, end_of(i))]
    check(not any(idents[j].replace(P, "") in S_PROMPTS for j in in_modes),
          "item 4 of #84: no action in any text mode can ask the grown-up anything: no alert, menu, Ask for Input, Show "
          "Result or notification, so every confirmation a run still has comes from iOS or Safari, not from the Shortcut")
    outs = [p for x, p in zip(idents, prm) if x == OUTP]
    check(all(p.get("WFNoOutputSurfaceBehavior") in S_NO_OUTPUT and isinstance(p.get("WFOutput"), str) and p.get("WFOutput") != ""
              for p in outs), "Stop and Output holds a raw id from ToolKit (Respond, Do Nothing or Copy to Clipboard) and a "
          "non-empty text", repr([(p.get("WFNoOutputSurfaceBehavior"), p.get("WFOutput")) for p in outs]))
    opens = [idents[i + 1] == OPEN and s_dig(prm[i + 1], "WFInput", "Value", "VariableName") == S_MODE_VAR[m]
             for m, i in zip(S_MODES[1:3], mode_ifs[1:3])]
    check(len(opens) == 2 and all(opens), "profile and settings each open their own link variable first", repr(opens))

    # -- the device gate, in the trust mode and in the certificate mode: one Get Device Details each, a Text copy of it,
    #    DeviceKind, one If, one branch per kind. The certificate mode's two branches each end in a Wait to Return.
    def reads_var(i, name):  # True when the If at i tests the named variable
        return s_dig(prm[i], "WFInput", "Variable", "Value", "VariableName") == name

    def sets_kind(i):
        """The word an If on the model gives DeviceKind: its whole body is a Text of one word, kept as DeviceKind."""
        body = list(range(i + 1, end_of(i)))
        if (len(groups[prm[i]["GroupingIdentifier"]]) == 2 and len(body) == 2 and idents[body[0]] == TXT
                and idents[body[1]] == SETV and prm[body[1]].get("WFVariableName") == S_KIND
                and s_dig(prm[body[1]], "WFInput", "Value", "OutputUUID") == prm[body[0]].get("UUID")):
            return prm[body[0]].get("WFTextActionText")
        return None
    WAIT = P + "waittoreturn"
    want_kc = {"BundleIdentifier": S_KEYCHAIN, "Name": "Keychain Access", "TeamIdentifier": "0000000000"}
    link_of = {n: {"Value": {"Type": "Variable", "VariableName": n}, "WFSerializationType": "WFTextTokenAttachment"}
               for n in ("Settings About Link", "Settings Profile Link")}
    dev_ifs = []

    def gate(word, t_if, mac_kinds, other_kinds, link, tail_kinds, tail_calls):
        """Check one device gate: the block that reads the model, the two tests of it, the one If on DeviceKind and what
        follows it. Returns the index of the mode's Get Device Details, or -1."""
        if t_if < 0:
            check(False, word + ": the mode exists")
            return -1
        inside = range(t_if, end_of(t_if) + 1)
        devs = [i for i in inside if idents[i] == GETDEV]
        d = devs[0] if len(devs) == 1 else -1
        check(len(devs) == 1 and t_if < d < end_of(t_if) and set(prm[d]) == {"UUID", "WFDeviceDetail"}
              and prm[d].get("WFDeviceDetail") == "Device Model",
              word + ": exactly one Get Device Details action, reading the Device Model, and it sits inside the " + word +
              " mode: the device is asked once, and only when the page sends " + word, repr(devs))
        model_text = ({"Value": {"string": "￼", "attachmentsByRange": {"{0, 1}": {
            "OutputName": "Device Details", "OutputUUID": prm[d].get("UUID"), "Type": "ActionOutput"}}},
            "WFSerializationType": "WFTextTokenString"} if d >= 0 else None)
        reads = [i for i, p in enumerate(prm) if d >= 0 and prm[d].get("UUID") in set(s_values(p, "OutputUUID"))]
        check(d >= 0 and reads == [d + 1] and idents[d + 1] == TXT and prm[d + 1].get("WFTextActionText") == model_text
              and idents[d + 2] == SETV and prm[d + 2].get("WFVariableName") == S_MODEL
              and s_dig(prm[d + 2], "WFInput", "Value", "OutputUUID") == prm[d + 1].get("UUID")
              and s_dig(prm[d + 2], "WFInput", "WFSerializationType") == "WFTextTokenAttachment",
              word + ": the Get Device Details answer goes only into a Text that holds nothing else, and Set Variable keeps "
              "that Text as Device Model: every test reads a Text copy, never the device value itself", repr(reads))
        check(d >= 0 and idents[d + 3] == TXT and prm[d + 3].get("WFTextActionText") == "iPhone" and idents[d + 4] == SETV
              and prm[d + 4].get("WFVariableName") == S_KIND
              and s_dig(prm[d + 4], "WFInput", "Value", "OutputUUID") == prm[d + 3].get("UUID"),
              word + ": DeviceKind is set to iPhone before any test, the answer for a device that is neither a Mac nor an "
              "iPad, so it is set on every path")
        model_ifs = [i for i in starts if i in inside and reads_var(i, S_MODEL)]
        kind_ifs = [i for i in starts if i in inside and reads_var(i, S_KIND)]
        dev_ifs.extend(model_ifs + kind_ifs)
        check([(prm[i].get("WFCondition"), prm[i].get("WFConditionalActionString"), sets_kind(i)) for i in model_ifs]
              == [(S_CONTAINS, "Mac", "Mac"), (S_CONTAINS, "iPad", "iPad")] and d >= 0 and model_ifs[0] > d + 4,
              word + ": two Ifs test the Device Model text with Contains (code 99) against the literal Mac and then iPad, "
              "and each one gives DeviceKind exactly that word",
              repr([(prm[i].get("WFCondition"), prm[i].get("WFConditionalActionString")) for i in model_ifs]))
        k = kind_ifs[0] if len(kind_ifs) == 1 else -1
        mem = groups[prm[k]["GroupingIdentifier"]] if k >= 0 else []
        shape3 = [m for m, _ in mem] == [0, 1, 2]
        mac_ids = list(range(mem[0][1] + 1, mem[1][1])) if shape3 else []
        other_ids = list(range(mem[1][1] + 1, mem[2][1])) if shape3 else []
        check(shape3 and (prm[k].get("WFCondition"), prm[k].get("WFConditionalActionString")) == (4, "Mac")
              and t_if < k < end_of(t_if) and len(model_ifs) == 2 and k > model_ifs[1],
              word + ": one If on DeviceKind tests Is (code 4) against the literal Mac, has an Otherwise branch, comes after "
              "both tests of the model and sits inside the " + word + " mode")
        check(len(model_ifs + kind_ifs) == 3 and all(isinstance(prm[i].get("WFConditionalActionString"), str)
                                                     and prm[i]["WFConditionalActionString"] != "" for i in model_ifs + kind_ifs),
              word + ": no device If holds a variable in its compare field: the three compare words are plain strings "
              "(Mac, iPad, Mac)")
        check(shape3 and [idents[j] for j in mac_ids] == mac_kinds and prm[mac_ids[0]].get("WFAppIdentifier") == S_KEYCHAIN
              and prm[mac_ids[0]].get("WFSelectedApp") == want_kc
              and set(prm[mac_ids[0]]) == {"UUID", "WFAppIdentifier", "WFSelectedApp"},
              word + ": the Mac branch is one Open App on Keychain Access (" + S_KEYCHAIN + "), written like the Settings "
              "one, " + ("then a Wait to Return, " if WAIT in mac_kinds else "") + "and nothing else: no Open URL, no alert, "
              "no script", repr([idents[j] for j in mac_ids]))
        check(shape3 and [idents[j] for j in other_ids] == other_kinds and prm[other_ids[0]].get("WFInput") == link_of[link]
              and set(prm[other_ids[0]]) == {"UUID", "WFInput"},
              word + ": the Otherwise branch, for an iPad or iPhone, is Open URL on the " + link + " variable" +
              (", then a Wait to Return" if WAIT in other_kinds else ", the one action the trust mode always had, with the "
               "same parameters as before"), repr([idents[j] for j in other_ids]))
        tail = list(range(mem[2][1] + 1, end_of(t_if))) if shape3 else []
        check(shape3 and [idents[j] for j in tail] == tail_kinds
              and [s_get_var(prm[j]) for j in tail if idents[j] == DL] == tail_calls and prm[tail[-1]].get("WFOutput") == word,
              word + ": both branches leave the If and go on to the same return path, written once after the End If: "
              + ("the two requests and " if tail_calls else "") + "Stop and Output " + word + ", so a Mac and an iPad give "
              "the page the same answer", repr([idents[j] for j in tail]))
        return d
    d_trust = gate("trust", mode_ifs[3] if len(mode_ifs) == 5 else -1, [OPENAPP], [OPEN], "Settings About Link",
                   [DL, DL, OUTP], ["Seen Shortcut URL", "Seen Trust URL"])
    d_cert = gate("certificate", cert_if, [OPENAPP, WAIT], [OPEN, WAIT], "Settings Profile Link", [OUTP], [])
    check([i for i, x in enumerate(idents) if x == GETDEV] == [d_trust, d_cert] and -1 not in (d_trust, d_cert),
          "two Get Device Details actions in the whole Shortcut, one inside trust and one inside certificate: the device is "
          "never asked in ping, profile, settings or the walkthrough")
    check(not any("script" in x for x in idents) and b"add-trusted-cert" not in raw and b"x-apple.systempreferences" not in raw
          and b"keychain://" not in raw,
          "no Run Shell Script or other script action, no security add-trusted-cert (it needs Allow Running Scripts and a "
          "password prompt), no System Settings pane link and no invented Keychain Access link")

    def holds(name, url):
        js = [j for j, p in enumerate(prm) if idents[j] == SETV and p.get("WFVariableName") == name]
        return (len(js) == 1 and js[0] > 0 and idents[js[0] - 1] == URLA and prm[js[0] - 1].get("WFURLActionURL") == url
                and s_dig(prm[js[0]], "WFInput", "Value", "OutputUUID") == prm[js[0] - 1].get("UUID")
                and len(mode_ifs) == 5 and js[0] < mode_ifs[0])
    check(all(holds(n, u) for n, u in S_VARS.items()),
          "the five address variables hold exactly the two seen URLs, the profile URL and the two prefs: links, set "
          "before the modes that use them", repr({n: holds(n, u) for n, u in S_VARS.items()}))

    # -- the walkthrough: the same first call, alerts, Ifs on the reply, requests, waits, Open URL, Open App
    m_starts = [i for i, (x, p) in enumerate(zip(idents, prm)) if x == MENU and p.get("WFControlFlowMode") == 0]
    j = (m_starts[0] - 1) if m_starts else -1
    while j >= 0 and idents[j] == CMT:
        j -= 1
    check(bool(m_starts) and j > last_mode_end and idents[j] == DL and s_get_var(prm[j]) == "Seen Shortcut URL"
          and prm[j].get("UUID") not in used and all(idents[k] == CMT for k in range(last_mode_end + 1, j)),
          "the walkthrough starts with the same call to the box, straight after the five modes and before the main menu")
    al = [(p.get("WFAlertActionTitle"), p.get("WFAlertActionMessage"), p.get("WFAlertActionCancelButtonShown"))
          for i, p in zip(idents, prm) if i == P + "alert"]
    said = sorted(m if isinstance(m, str) else repr(m) for _, m, _ in al)  # a token dict would be a reading of something
    check(said == sorted([S_STEP1, S_HINT_SETUP, S_HINT_CHECK, S_ON_ALREADY, S_ON_DONE, S_OFF_SETUP, S_OFF_CHECK]),
          "the seven alerts say exactly these words", repr(said))
    check(all(t == S_NAME and c is False for t, _, c in al), "every alert is titled with the Shortcut's name and has only an OK button")
    replies = [prm[i] for i in starts if not s_reads_mode(prm[i].get("WFInput")) and i not in dev_ifs]
    check(len(starts) == 13 and len(replies) == 2 and len(dev_ifs) == 6,
          "thirteen Ifs: the five mode tests, the six device tests (three in trust, three in certificate) and the two tests of the reply")
    check(all(p.get("WFCondition") == 100 for p in replies), "both Ifs on the reply test 'has any value' (code 100)",
          repr([p.get("WFCondition") for p in replies]))
    check(all(s_dig(p, "WFInput", "Variable", "Value", "VariableName") == "Trust Reply" for p in replies),
          "both Ifs on the reply test the Trust Reply text copy")
    check(not any("WFConditionalActionString" in p or "WFNumberValue" in p for p in replies),
          "no If on the reply compares it with a literal, so the reply is never text-tested (REPLY_CONTRACT rule 2); "
          "only the four mode Ifs compare, and they compare the Mode text, which the caller typed")
    dl = [i for i, x in enumerate(idents) if x == DL]
    check(len(dl) == 9 and all(prm[i].get("WFHTTPMethod") == "GET" for i in dl),
          "nine Get Contents of URL actions, all GET: six in the modes, one starting the walkthrough, two in its checks",
          repr(len(dl)))
    reply_dl = [i for i in dl if i + 1 < len(idents) and idents[i + 1] == TXT
                and s_dig(prm[i + 1], "WFTextActionText", "Value", "attachmentsByRange", "{0, 1}", "OutputUUID") == prm[i].get("UUID")]
    check(len(reply_dl) == 2 and all(s_get_var(prm[i]) == "Seen Trust URL" for i in reply_dl),
          "the two requests in the walkthrough's checks fetch the Seen Trust URL variable and nothing else, and a "
          "Text action copies each reply, so the If tests a Text copy", repr(len(reply_dl)))
    waits = [i for i, x in enumerate(idents) if x == P + "waittoreturn"]

    def prev_real(i):
        k = i - 1
        while k >= 0 and idents[k] == CMT:
            k -= 1
        return idents[k] if k >= 0 else None
    check(len(waits) == 8 and all(prev_real(i) in (OPEN, P + "openapp") for i in waits),
          "eight Wait to Return actions, each straight after an Open URL or an Open App: five in the walkthrough and three in "
          "the certificate mode (after the profile, and one in each branch of its device If)", repr(len(waits)))
    apps = [p for i, p in zip(idents, prm) if i == OPENAPP]
    named = {S_SETTINGS: "Settings", S_KEYCHAIN: "Keychain Access"}
    check(len(apps) == 4 and sorted(str(p.get("WFAppIdentifier")) for p in apps) == sorted([S_SETTINGS, S_SETTINGS, S_KEYCHAIN, S_KEYCHAIN])
          and all(set(s_dig(p, "WFSelectedApp") or {}) == {"BundleIdentifier", "Name", "TeamIdentifier"}
                  and s_dig(p, "WFSelectedApp", "BundleIdentifier") == p.get("WFAppIdentifier")
                  and s_dig(p, "WFSelectedApp", "Name") == named.get(p.get("WFAppIdentifier")) for p in apps),
          "four Open App actions: two open Settings (" + S_SETTINGS + ") in the walkthrough, two open Keychain Access (" +
          S_KEYCHAIN + "), one in the trust mode and one in the certificate mode, and each writes the app descriptor of "
          "ToolKit's WFSelectedApp: BundleIdentifier, Name and TeamIdentifier")
    check(idents.count(OPEN) == 8, "eight Open URL actions: three in the first four modes, two in the certificate mode and "
          "three in the walkthrough")

    # -- parameters: what Shortcuts needs on every action. These are the documented causes of the run-time error
    #    "Please choose a value for each parameter in this action." (REPLY_CONTRACT.md:23-25, BEST_PRACTICES.md:362)
    empty = [(i, idents[i].replace(P, ""), e) for i, p in enumerate(prm) for e in s_empties(p)]
    check(not empty, "no action has an empty parameter: no empty text, list or dictionary, and no token string with no "
          "text (cause 1)", repr(empty[:4]))
    check(all(isinstance(prm[i].get("WFConditionalActionString", ""), str) for i in starts),
          "no If holds a variable in its compare field: every compare text is a plain string (cause 2)")
    by_uuid = {p["UUID"]: x for x, p in zip(idents, prm) if "UUID" in p}
    kept = {}
    for x, p in zip(idents, prm):
        if x == SETV:
            kept.setdefault(p["WFVariableName"], set()).add(by_uuid.get(s_dig(p, "WFInput", "Value", "OutputUUID")))
    text_copy = []
    for i in starts:
        w = s_dig(prm[i].get("WFInput"), "Variable", "Value")
        name = w.get("VariableName") if isinstance(w, dict) and w.get("Type") == "Variable" else None
        text_copy.append(name is not None and kept.get(name) == {TXT})
    check(len(starts) == 13 and all(text_copy),
          "every one of the thirteen Ifs (the five mode tests, the six device tests, the two tests of the reply) tests a named "
          "variable that keeps a Text action's output, so a string or existence test never reads the Shortcut Input, a "
          "reply, a dictionary or the device value itself (cause 3)", repr(text_copy))
    scope, sets_at, branch_no, unset = [], [], {}, []
    for i, (x, p) in enumerate(zip(idents, prm)):
        flow, gid = p.get("WFControlFlowMode"), p.get("GroupingIdentifier")
        if x in (COND, MENU) and flow is not None:
            if flow == 0:
                branch_no[gid] = 0
                scope.append((gid, 0))
            elif flow == 1:
                branch_no[gid] += 1
                scope[-1] = (gid, branch_no[gid])
            else:
                scope.pop()
        here = tuple(scope)
        for name in set(s_var_reads(p)):
            if not any(n == name and here[:len(sp)] == sp for n, sp in sets_at):
                unset.append((i, x.replace(P, ""), name))
        if x == SETV:
            sets_at.append((p["WFVariableName"], here))
    check(not unset, "every named variable is set before it is read, in a block that encloses the read (no variable is "
          "unset on any path)", repr(unset[:4]))
    bad_keys = [(i, x.replace(P, ""), sorted(set(p) - S_KEYS.get(x.replace(P, ""), set()) - {"UUID"}))
                for i, (x, p) in enumerate(zip(idents, prm))
                if x.replace(P, "") not in S_KEYS or set(p) - S_KEYS[x.replace(P, "")] - {"UUID"}]
    check(not bad_keys, "every action carries only parameter keys that the working KidsMedia.xml, the golden exports or "
          "the ToolKit v78 summary show for that action", repr(bad_keys[:4]))
    check(all(set(prm[i]) == {"UUID", "WFURL", "WFHTTPMethod", "ShowHeaders"} and prm[i]["ShowHeaders"] is False
              and isinstance(prm[i].get("WFURL"), dict) for i in dl),
          "each Get Contents of URL carries exactly the keys a GET carries in the working KidsMedia.xml: WFURL, "
          "WFHTTPMethod, ShowHeaders (no body, header or JSON keys)")
    check(all(isinstance(prm[i].get("WFInput"), dict) and prm[i]["WFInput"].get("WFSerializationType") == "WFTextTokenAttachment"
              for i in range(len(idents)) if idents[i] == OPEN),
          "each Open URL takes its URL as a variable attachment, the form the working KidsMedia.xml uses")

    # -- the XML is what the generator writes, and the generator is reproducible (issue #84: one source, one hash)
    tmpd = tempfile.mkdtemp(prefix="km-secure-")
    try:
        regen = os.path.join(tmpd, "regen.xml")
        regen2 = os.path.join(tmpd, "regen2.xml")
        r = subprocess.run([sys.executable, "-I", SECURE_GEN, regen], capture_output=True, text=True, timeout=120)
        r2 = subprocess.run([sys.executable, "-I", SECURE_GEN, regen2], capture_output=True, text=True, timeout=120)
        if check(r.returncode == 0 and r2.returncode == 0 and os.path.isfile(regen) and os.path.isfile(regen2),
                 "gen_secure_setup.py runs", ((r.stderr or "") + (r2.stderr or ""))[-300:]):
            check(s_uuid_normalized(plistlib.load(open(regen, "rb"))) == s_uuid_normalized(doc),
                  "the XML is exactly what gen_secure_setup.py writes (UUIDs aside)")
            check(open(regen, "rb").read() == open(regen2, "rb").read(),
                  "two runs of gen_secure_setup.py write byte-identical XML: its UUIDs come from the build order, not from "
                  "uuidgen")
            check(open(regen, "rb").read() == raw,
                  "the committed KidsMediaSetup.xml is byte for byte what gen_secure_setup.py writes now")
    finally:
        shutil.rmtree(tmpd, ignore_errors=True)

    # -- the signed file
    if check(os.path.isfile(SECURE_SIGNED), "the signed .shortcut exists", SECURE_SIGNED):
        sraw = open(SECURE_SIGNED, "rb").read()
        check(len(sraw) > 20000, "the signed file is not empty (the signature adds about 19 KB)", str(len(sraw)))
        check(sraw[:4] == b"AEA1", "the signed file is an Apple Encrypted Archive, the container shortcuts sign writes", repr(sraw[:4]))
        check(sraw != raw, "the signed file is not the unsigned XML")

    # -- runs: every request is answered here, nothing contacts kidsmedia.local. The runs use the strict model of
    #    "Please choose a value for each parameter": a string test on no value, or on a list or dictionary, stops the run.
    print("13 KidsMediaSetup: runs for each input, and for a trusted, an empty, an untrusted and an unreachable box")

    def box_ok(url):  # the box answers both seen calls with its JSON
        return S_REPLY

    def empty_trust(url):  # the https call completes with no text
        return b"" if url.startswith("https://") else S_REPLY

    def untrusted(url):  # the box answers over http, but the https call fails: the certificate is not trusted yet
        if url.startswith("https://"):
            raise NetError("the certificate for this server is not trusted")
        return S_REPLY

    def box_off(url):  # nothing answers: box off, no Wi-Fi, or Local Network access refused
        raise NetError("could not connect to the server")

    def ev(rt):
        return list(rt.timeline)

    T = S_NAME
    call1 = [("fetch", S_SEEN_SHORTCUT)]
    start = call1 + [("menu", S_MENU[0]), ("alert", T, S_STEP1), ("open", S_PROFILE), ("wait",)]
    deep2 = [("menu", S_DEEP2), ("open", S_PREFS_PROFILE), ("wait",)]
    plain2 = [("menu", S_PLAIN), ("app", S_SETTINGS), ("wait",)]
    deep3 = [("menu", S_DEEP3), ("open", S_PREFS_ABOUT), ("wait",)]
    plain3 = [("menu", S_PLAIN), ("app", S_SETTINGS), ("wait",)]

    def finish(hint, last=None):
        return [("alert", T, hint), ("fetch", S_SEEN_TRUST)] + ([("alert", T, last)] if last else [])

    runs = []

    def scenario(label, answers, fetch, want, error=None, shortcut_input=None):
        rt = Runtime(actions, "http://127.0.0.1:9", "http://127.0.0.1:9", answers, fetch=fetch,
                     shortcut_input=shortcut_input, strict_tests=True)
        rt.run()
        runs.append(rt)
        if error:
            check(isinstance(rt.error, error), label + ": the request fails and Shortcuts stops with its own error", repr(rt.error))
        else:
            check(rt.error is None, label + ": no runtime error", repr(rt.error))
        check(rt.answers == [], label + ": every scripted answer was used", repr(rt.answers))
        check(ev(rt) == want, label + ": requests, menus, alerts, opens and waits happen in this order", repr(ev(rt)))
        check(rt.output is None, label + ": the walkthrough gives no output", repr(rt.output))
        return rt

    # run by hand: no input
    r1 = scenario("setup, both deep links, trusted", [S_MENU[0], S_DEEP2, S_DEEP3], box_ok,
                  start + deep2 + deep3 + finish(S_HINT_SETUP, S_ON_DONE))
    scenario("setup, both Open Settings buttons, trusted", [S_MENU[0], S_PLAIN, S_PLAIN], box_ok,
             start + plain2 + plain3 + finish(S_HINT_SETUP, S_ON_DONE))
    scenario("setup, deep link then Open Settings, trusted", [S_MENU[0], S_DEEP2, S_PLAIN], box_ok,
             start + deep2 + plain3 + finish(S_HINT_SETUP, S_ON_DONE))
    scenario("setup, Open Settings then deep link, trusted", [S_MENU[0], S_PLAIN, S_DEEP3], box_ok,
             start + plain2 + deep3 + finish(S_HINT_SETUP, S_ON_DONE))
    scenario("check, trusted", [S_MENU[1]], box_ok, call1 + [("menu", S_MENU[1])] + finish(S_HINT_CHECK, S_ON_ALREADY))
    scenario("check, empty reply", [S_MENU[1]], empty_trust, call1 + [("menu", S_MENU[1])] + finish(S_HINT_CHECK, S_OFF_CHECK))
    scenario("setup, empty reply", [S_MENU[0], S_DEEP2, S_DEEP3], empty_trust,
             start + deep2 + deep3 + finish(S_HINT_SETUP, S_OFF_SETUP))
    r8 = scenario("check, https call fails", [S_MENU[1]], untrusted, call1 + [("menu", S_MENU[1])] + finish(S_HINT_CHECK),
                  NetError)
    r9 = scenario("setup, https call fails", [S_MENU[0], S_DEEP2, S_DEEP3], untrusted,
                  start + deep2 + deep3 + finish(S_HINT_SETUP), NetError)
    r10 = scenario("box unreachable", [], box_off, call1, NetError)
    # any other text is not a mode, so it runs the same walkthrough: an empty text, a word that is not a mode, and
    # near misses of two modes (Is must not be Contains or Begins With)
    for text_in in ("", "hello", "pings", "profiles", "untrusted"):
        scenario("setup, the text %r is not a mode, trusted" % text_in, [S_MENU[0], S_DEEP2, S_DEEP3], box_ok,
                 start + deep2 + deep3 + finish(S_HINT_SETUP, S_ON_DONE), shortcut_input=text_in)
    scenario("check, the text 'pong' is not a mode, trusted", [S_MENU[1]], box_ok,
             call1 + [("menu", S_MENU[1])] + finish(S_HINT_CHECK, S_ON_ALREADY), shortcut_input="pong")
    check(r1.vars.get(S_MODE_NAME) == "" and r1.shortcut_input is None,
          "a run with no input keeps an empty Text in Mode, and goes on to the walkthrough", repr(r1.vars.get(S_MODE_NAME)))

    mp = prompts(r1, "menu")
    check([p for p, _ in mp] == [S_MENU_PROMPT, S_STEP2, S_STEP3],
          "the three menus show the main prompt, then step 2 and step 3, word for word", repr([p for p, _ in mp]))
    check([o for _, o in mp] == [S_MENU, [S_DEEP2, S_PLAIN], [S_DEEP3, S_PLAIN]],
          "the buttons: the two modes, then a link and Open Settings for each Settings step", repr([o for _, o in mp]))
    for lbl, rt in (("failing check", r8), ("failing setup", r9)):
        evs = ev(rt)
        check(not any("Secure mode is" in e[2] for e in rt.timeline if e[0] == "alert"), lbl + ": no 'Secure mode is on' alert is shown")
        check(bool(rt.timeline) and rt.timeline[-1] == ("fetch", S_SEEN_TRUST), lbl + ": the https request is the last thing that ran")
        check(len(evs) >= 2 and evs[-2][0] == "alert" and "shows an error" in evs[-2][2],
              lbl + ": the alert that says what an error means came just before the https request")
    check(ev(r10) == call1 and not r10.ui_log and not r10.alerts,
          "when the box cannot be reached the walkthrough stops at its first call, before any menu or alert", repr(ev(r10)))
    check(all(ev(rt)[:1] == call1 for rt in runs), "every walkthrough run starts with the call that tells the box the Shortcut ran")
    check({e[1] for rt in runs for e in rt.timeline if e[0] == "fetch"} == {S_SEEN_SHORTCUT, S_SEEN_TRUST},
          "the only requests a walkthrough run makes are the two seen calls")
    check(all(sum(1 for e in rt.timeline if e == ("fetch", S_SEEN_SHORTCUT)) == 1
              and sum(1 for e in rt.timeline if e == ("fetch", S_SEEN_TRUST)) <= 1 for rt in runs),
          "each walkthrough run makes the first call once and the https call at most once")
    check({e[1] for rt in runs for e in rt.timeline if e[0] == "app"} == {S_SETTINGS}, "Open App goes only to Settings")

    def waits_follow(rt):
        kinds = [e[0] for e in ev(rt)]
        return all(i > 0 and kinds[i - 1] in ("open", "app") for i, k in enumerate(kinds) if k == "wait")
    check(all(waits_follow(rt) for rt in runs), "in every run each Wait to Return comes straight after an Open URL or an Open App")

    # run by the /secure page: each of the four texts, with no answers to give, so a menu or a prompt would stop the run
    mruns, bad_runs = [], []

    def mode_run(word, fetch, want, error=None):
        rt = Runtime(actions, "http://127.0.0.1:9", "http://127.0.0.1:9", [], fetch=fetch, shortcut_input=word,
                     strict_tests=True)
        rt.run()
        (bad_runs if error else mruns).append(rt)
        tag = "text %s, %s" % (word, "box unreachable" if fetch is box_off else "https call fails" if fetch is untrusted
                               else "box answers")
        if error:
            check(isinstance(rt.error, error) and rt.output is None, tag + ": Shortcuts stops with its own error and gives "
                  "no output", repr((rt.error, rt.output)))
        else:
            check(rt.error is None, tag + ": no runtime error", repr(rt.error))
            check(rt.output == S_OUT[word], tag + ": the output the page reads is %r" % S_OUT[word], repr(rt.output))
            check(rt.vars.get(S_MODE_NAME) == word, tag + ": Mode holds the text the page sent", repr(rt.vars.get(S_MODE_NAME)))
        check(ev(rt) == want, tag + ": it does only this, in this order", repr(ev(rt)))
        return rt

    s1, s2 = ("fetch", S_SEEN_SHORTCUT), ("fetch", S_SEEN_TRUST)
    rp = mode_run("ping", box_ok, [s1, ("output", "pong")])
    mode_run("profile", box_ok, [("open", S_PROFILE), s1, ("output", "profile")])
    mode_run("settings", box_ok, [("open", S_PREFS_PROFILE), s1, ("output", "settings")])
    mode_run("trust", box_ok, [("open", S_PREFS_ABOUT), s1, s2, ("output", "trust")])
    # certificate on the runtime's default device (an iPad): the request first, the profile, a wait, the Settings profile
    # link, a wait, then the output. Nothing else, and never the https call.
    rc = mode_run("certificate", box_ok, [s1, ("open", S_PROFILE), ("wait",), ("open", S_PREFS_PROFILE), ("wait",),
                                          ("output", "certificate")])
    # a failed request can never stop the page opening: in the three open modes the Open URL is already done
    mode_run("ping", box_off, [s1], NetError)
    mode_run("profile", box_off, [("open", S_PROFILE), s1], NetError)
    mode_run("settings", box_off, [("open", S_PREFS_PROFILE), s1], NetError)
    mode_run("trust", box_off, [("open", S_PREFS_ABOUT), s1], NetError)
    mode_run("trust", untrusted, [("open", S_PREFS_ABOUT), s1, s2], NetError)
    # certificate calls the box first, so a box that cannot be reached stops it before anything opens
    mode_run("certificate", box_off, [s1], NetError)
    allm = mruns + bad_runs
    check(rp.timeline == [s1, ("output", "pong")] and rp.ui_log == [] and rp.alerts == [] and rp.opened == [],
          "ping tells the box and outputs pong: no alert, no menu, no Open URL, no app switch", repr(rp.timeline))
    check(all(rt.ui_log == [] and rt.alerts == [] for rt in allm), "no mode shows an alert or asks a question, even when a request fails")
    check(not any(e[0] in ("wait", "app", "menu", "alert") for rt in allm if rt.shortcut_input != "certificate"
                  for e in rt.timeline), "ping, profile, settings and trust open no app and wait for no return")
    check(all(ev(rt)[:1] == [("open", S_OPEN[rt.shortcut_input])] for rt in allm
              if rt.shortcut_input in ("profile", "settings", "trust")),
          "in profile, settings and trust the page is always opened first, whether or not the requests then work")
    check(rc.timeline[0] == s1 and rc.timeline.index(("open", S_PROFILE)) < rc.timeline.index(("open", S_PREFS_PROFILE))
          and rc.timeline[rc.timeline.index(("open", S_PROFILE)) + 1] == ("wait",)
          and s2 not in rc.timeline and ("open", S_PREFS_ABOUT) not in rc.timeline,
          "certificate tells the box first, opens the profile, waits for the grown-up before Settings opens, makes no https "
          "trust call and never opens the About page", repr(rc.timeline))
    check(sum(1 for e in rc.timeline if e[0] == "wait") == 2 and rc.opened == [S_PROFILE, S_PREFS_PROFILE]
          and rc.ui_log == [] and rc.alerts == [],
          "a certificate run waits twice, opens exactly the profile and then the Settings profile link, and shows nothing",
          repr(rc.timeline))
    check({e[1] for rt in runs + allm for e in rt.timeline if e[0] == "open"} == {S_PROFILE, S_PREFS_PROFILE, S_PREFS_ABOUT},
          "Open URL goes only to the profile link and the two prefs: links, in the walkthrough and in the modes")
    fetched = [e[1] for rt in runs + allm for e in rt.timeline if e[0] == "fetch"]
    check(set(fetched) == {S_SEEN_SHORTCUT, S_SEEN_TRUST} and all(u.startswith("https://") == (u == S_SEEN_TRUST) for u in fetched),
          "Get Contents of URL goes only to the two seen URLs, and only the trust call uses https")
    check(sorted(str(rt.output) for rt in mruns) == sorted(S_OUT.values()), "the five modes give back five different words")

    # the trust text on each kind of device. A Mac goes to Keychain Access; every other device takes the Settings path as
    # before. The runs above ask an iPad (the runtime's default model), so they are also the regression for the iPad path:
    # their timelines are the ones written before the device gate existed.
    dev_runs, cdev_runs = [], []

    def device_run(model, fetch, want, kind, error=None, word="trust"):
        rt = Runtime(actions, "http://127.0.0.1:9", "http://127.0.0.1:9", [], fetch=fetch, shortcut_input=word,
                     strict_tests=True, device_model=model)
        rt.run()
        (cdev_runs if word == "certificate" else dev_runs).append(rt)
        tag = "%s on a device that says %r, %s" % (word, model, "box unreachable" if fetch is box_off
                                                    else "https call fails" if fetch is untrusted else "box answers")
        if error:
            check(isinstance(rt.error, error) and rt.output is None,
                  tag + ": Shortcuts stops with its own error and gives no output", repr((rt.error, rt.output)))
        else:
            check(rt.error is None, tag + ": no runtime error", repr(rt.error))
            check(rt.output == word, tag + ": the output the page reads is %s, the same on every device" % word, repr(rt.output))
        check(ev(rt) == want, tag + ": it does only this, in this order", repr(ev(rt)))
        # certificate calls the box before it asks the device, so a box that cannot be reached means the device is never asked
        reads = 0 if (word == "certificate" and error) else 1
        check(rt.device_reads == reads, tag + ": the device is asked %s" % ("exactly once" if reads else "never"),
              repr(rt.device_reads))
        check(rt.vars.get(S_KIND) == kind, tag + ": DeviceKind is %s" % kind, repr(rt.vars.get(S_KIND)))
        check(rt.ui_log == [] and rt.alerts == [], tag + ": no alert and no menu")
        return rt

    to_keychain, to_settings = [("app", S_KEYCHAIN)], [("open", S_PREFS_ABOUT)]
    for model, kind in (("Mac", "Mac"), ("Mac mini", "Mac"), ("MacBook Neo", "Mac"), ("iPad", "iPad"), ("iPad Pro", "iPad"),
                        ("iPhone", "iPhone"), ("iPod touch", "iPhone"), ("", "iPhone")):
        device_run(model, box_ok, (to_keychain if kind == "Mac" else to_settings) + [s1, s2, ("output", "trust")], kind)
    device_run("Mac", box_off, to_keychain + [s1], "Mac", NetError)
    device_run("Mac", untrusted, to_keychain + [s1, s2], "Mac", NetError)
    device_run("iPhone", box_off, to_settings + [s1], "iPhone", NetError)
    device_run("iPhone", untrusted, to_settings + [s1, s2], "iPhone", NetError)
    mac_runs = [rt for rt in dev_runs if rt.device_model.startswith("Mac")]
    other_runs = [rt for rt in dev_runs if rt not in mac_runs]
    check(len(mac_runs) == 5 and all(("app", S_KEYCHAIN) in rt.timeline and not any(e[0] == "open" for e in rt.timeline)
                                     for rt in mac_runs),
          "on a Mac the trust text launches Keychain Access and opens no URL: no prefs: link, which means nothing there",
          repr(len(mac_runs)))
    check(len(other_runs) == 7 and all(not any(e[0] == "app" for e in rt.timeline)
                                       and ("open", S_PREFS_ABOUT) in rt.timeline for rt in other_runs),
          "on an iPad, an iPhone or a device that says nothing useful the trust text launches no app and opens the Settings "
          "About link, as before", repr(len(other_runs)))
    ok_mac = next(rt for rt in dev_runs if rt.device_model == "Mac" and rt.error is None)
    ok_ipad = next(rt for rt in dev_runs if rt.device_model == "iPad" and rt.error is None)
    check(ev(ok_mac)[1:] == ev(ok_ipad)[1:] == [s1, s2, ("output", "trust")] and ok_mac.output == ok_ipad.output == "trust",
          "a Mac and an iPad end on the same return path: the same two requests, then the same Stop and Output trust")
    iad = next(rt for rt in mruns if rt.shortcut_input == "trust")
    check(ev(iad) == ev(ok_ipad) == [("open", S_PREFS_ABOUT), s1, s2, ("output", "trust")] and iad.device_reads == 1,
          "the iPad's trust run is exactly the run written before the device gate: Open URL on the Settings About link, the "
          "two requests, Stop and Output trust", repr(ev(iad)))

    # the certificate text on each kind of device (issue #84): the request and the profile come first on every device, then
    # a Mac goes to Keychain Access and every other device to the Settings profile link, each followed by a wait. The https
    # trust call is not part of it, so a box whose https call fails changes nothing.
    c_head = [s1, ("open", S_PROFILE), ("wait",)]

    def c_want(kind):
        return c_head + ([("app", S_KEYCHAIN)] if kind == "Mac" else [("open", S_PREFS_PROFILE)]) + [("wait",), ("output", "certificate")]
    for model, kind in (("Mac", "Mac"), ("Mac mini", "Mac"), ("MacBook Neo", "Mac"), ("iPad", "iPad"), ("iPad Pro", "iPad"),
                        ("iPhone", "iPhone"), ("iPod touch", "iPhone"), ("", "iPhone")):
        device_run(model, box_ok, c_want(kind), kind, word="certificate")
    device_run("iPad", untrusted, c_want("iPad"), "iPad", word="certificate")
    device_run("Mac", untrusted, c_want("Mac"), "Mac", word="certificate")
    device_run("Mac", box_off, [s1], None, NetError, word="certificate")
    device_run("iPhone", box_off, [s1], None, NetError, word="certificate")
    c_ok = [rt for rt in cdev_runs if rt.error is None]
    c_mac = [rt for rt in c_ok if rt.device_model.startswith("Mac")]
    c_other = [rt for rt in c_ok if not rt.device_model.startswith("Mac")]
    check(len(c_mac) == 4 and all(("app", S_KEYCHAIN) in rt.timeline and rt.opened == [S_PROFILE] for rt in c_mac),
          "on a Mac the certificate text opens the profile, waits, then launches Keychain Access, and opens no prefs: link",
          repr(len(c_mac)))
    check(len(c_other) == 6 and all(not any(e[0] == "app" for e in rt.timeline) and rt.opened == [S_PROFILE, S_PREFS_PROFILE]
                                    for rt in c_other),
          "on an iPad, an iPhone or a device that says nothing useful the certificate text launches no app and opens the "
          "profile and then the Settings profile link", repr(len(c_other)))
    check(all(ev(rt)[:3] == c_head and ev(rt)[-1] == ("output", "certificate") and sum(e[0] == "wait" for e in ev(rt)) == 2
              for rt in c_ok), "on every kind of device a certificate run starts with the request, the profile and a wait, "
          "and ends after a second wait with Stop and Output certificate")
    check(all(s2 not in ev(rt) and ("open", S_PREFS_ABOUT) not in ev(rt) for rt in cdev_runs + [rc]),
          "no certificate run makes the https trust call or opens the About page: that is the trust text's job")
    check(all(ev(rt) == [s1] and rt.opened == [] for rt in cdev_runs if rt.error is not None),
          "a certificate run whose first request fails stops there: nothing was opened and the device was never asked")
    check(all(rt.device_reads == (1 if rt.shortcut_input == "trust" or (rt.shortcut_input == "certificate" and rt.error is None)
                                  else 0) for rt in runs + allm + dev_runs + cdev_runs),
          "the device is asked only in the trust and certificate modes, once: never in ping, profile, settings or the "
          "walkthrough")
    check({e[1] for rt in dev_runs + cdev_runs for e in rt.timeline if e[0] == "app"} == {S_KEYCHAIN},
          "on every kind of device Open App goes only to Keychain Access, and only on a Mac")
    check(all(waits_follow(rt) for rt in allm + dev_runs + cdev_runs),
          "in every mode run each Wait to Return comes straight after an Open URL or an Open App")

    # the strict model can fail: the first build's mode tests read the Shortcut Input itself, and on a run from the app
    # (no input) the model stops that run with the error the owner saw ("Please choose a value for each parameter")
    import copy
    old = copy.deepcopy(actions)
    first_if = next(i for i, a in enumerate(old) if a["WFWorkflowActionIdentifier"] == COND
                    and a["WFWorkflowActionParameters"]["WFControlFlowMode"] == 0)
    old[first_if]["WFWorkflowActionParameters"]["WFInput"] = {
        "Type": "Variable", "Variable": {"Value": {"Type": "ExtensionInput"}, "WFSerializationType": "WFTextTokenAttachment"}}
    ro = Runtime(old, "http://127.0.0.1:9", "http://127.0.0.1:9", [S_MENU[1]], fetch=box_ok, shortcut_input=None, strict_tests=True)
    ro.run()
    check(isinstance(ro.error, Halt) and "Please choose a value for each parameter" in str(ro.error),
          "the strict model stops a run with no input when a mode test reads the Shortcut Input itself (the first build)",
          repr(ro.error))
    ro2 = Runtime(old, "http://127.0.0.1:9", "http://127.0.0.1:9", [], fetch=box_ok, shortcut_input="ping", strict_tests=True)
    ro2.run()
    check(ro2.error is None and ro2.output == "pong",
          "the same first-build test is fine when the page sends text: the failure is the run with no input only", repr(ro2.error))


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
