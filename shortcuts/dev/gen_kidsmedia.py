#!/usr/bin/env python3
"""Generate the KidsMedia Shortcut as an XML plist.

usage: python3 -I gen_kidsmedia.py <out.xml>
Every UUID comes from the system uuidgen. Plain stdlib (plistlib, subprocess, urllib.parse).
Every action is a built-in Shortcuts action and the Shortcut needs no other app. Play opens the KidsMedia web app
in Safari at <box address>/#/play/<path>[?x-success=...&x-cancel=...]; the page plays the file.
"""
import plistlib
import re
import subprocess
import sys
import urllib.parse

OUT = sys.argv[1]
OBJ = "￼"
A = []

# ---- settings: change here, run this script, validate, sign ---------------------------------------
# The name the Shortcut is installed under. WFWorkflowName and the return link both use it, so a Shortcut renamed
# in the Shortcuts app needs this changed and a rebuild (or RETURN_TO_SHORTCUT = False).
SHORTCUT_NAME = "KidsMedia"
# True: the play link carries x-success and x-cancel, both pointing back at this Shortcut, so the web page re-opens
# it when the video ends or the player is closed. False: the link is only <box address>/#/play/<path>.
RETURN_TO_SHORTCUT = True
RETURN_URL = "shortcuts://run-shortcut?name=" + urllib.parse.quote(SHORTCUT_NAME, safe="")
_RETURN_ENC = urllib.parse.quote(RETURN_URL, safe="")  # the whole callback URL as one query value
RETURN_PARAMS = ("?x-success=" + _RETURN_ENC + "&x-cancel=" + _RETURN_ENC) if RETURN_TO_SHORTCUT else ""


def newid():
    return subprocess.check_output(["uuidgen"], text=True).strip().upper()


def u16(s):
    return len(s.encode("utf-16-le")) // 2


def act(ident, params=None, uid=None):
    p = dict(params or {})
    if uid:
        p["UUID"] = uid
    A.append({"WFWorkflowActionIdentifier": ident, "WFWorkflowActionParameters": p})
    return uid


# ---- token helpers -------------------------------------------------------
def out(uid, name):
    return {"OutputName": name, "OutputUUID": uid, "Type": "ActionOutput"}


def var(name, key=None):
    d = {"Type": "Variable", "VariableName": name}
    if key:
        d["Aggrandizements"] = [{"Type": "WFDictionaryValueVariableAggrandizement", "DictionaryKey": key}]
    return d


def att(ref):
    return {"Value": ref, "WFSerializationType": "WFTextTokenAttachment"}


def cin(ref):
    return {"Type": "Variable", "Variable": att(ref)}


def real(s):
    """Raw-string regexes carry the text \\uXXXX; the plist must carry the real character."""
    return re.sub(r"\\u([0-9a-fA-F]{4})", lambda m: chr(int(m.group(1), 16)), s)


def tstr(*parts):
    s, m = "", {}
    for p in parts:
        if isinstance(p, str):
            s += real(p)
        else:
            m["{%d, 1}" % u16(s)] = p
            s += OBJ
    if not m:
        return s
    return {"Value": {"string": s, "attachmentsByRange": m}, "WFSerializationType": "WFTextTokenString"}


# ---- simple actions -------------------------------------------------------
def comment(t):
    act("is.workflow.actions.comment", {"WFCommentActionText": t})


def text(*parts):
    u = newid()
    act("is.workflow.actions.gettext", {"WFTextActionText": tstr(*parts)}, u)
    return u


def number(n):
    u = newid()
    act("is.workflow.actions.number", {"WFNumberActionNumber": n}, u)
    return u


def setvar(name, ref):
    act("is.workflow.actions.setvariable", {"WFVariableName": name, "WFInput": att(ref)}, newid())


def appendvar(name, ref):
    act("is.workflow.actions.appendvariable", {"WFVariableName": name, "WFInput": att(ref)}, newid())


def getval(ref, key):
    u = newid()
    act("is.workflow.actions.getvalueforkey",
        {"WFInput": att(ref), "WFDictionaryKey": key, "WFGetDictionaryValueType": "Value"}, u)
    return u


def count(ref):
    u = newid()
    # The validator requires WFInput; ToolKit names the parameter Input. Both carry the same list.
    act("is.workflow.actions.count", {"WFCountType": "Items", "WFInput": att(ref), "Input": att(ref)}, u)
    return u


def math_mod(ref, n="60"):
    u = newid()
    act("is.workflow.actions.math", {"WFMathOperation": "…", "WFInput": att(ref), "WFMathOperand": n,
                                      "WFScientificMathOperation": "Modulus", "WFScientificMathOperand": n}, u)
    return u


def math_op(op, ref, operand):
    u = newid()
    p = {"WFInput": att(ref), "WFMathOperand": operand if isinstance(operand, str) else att(operand)}
    if op:
        p["WFMathOperation"] = op
    act("is.workflow.actions.math", p, u)
    return u


def repl(ref, find, rep=None, regex=False, case=True):
    u = newid()
    p = {"WFInput": tstr(ref), "WFReplaceTextFind": real(find), "WFReplaceTextRegularExpression": regex,
         "WFReplaceTextCaseSensitive": case}
    if rep is not None:
        p["WFReplaceTextReplace"] = rep
    act("is.workflow.actions.text.replace", p, u)
    return u


def split(ref):
    u = newid()
    act("is.workflow.actions.text.split", {"text": tstr(ref)}, u)
    return u


def match(ref, *pattern_parts):
    u = newid()
    act("is.workflow.actions.text.match", {"text": tstr(ref), "WFMatchTextPattern": tstr(*pattern_parts),
                                           "WFMatchTextCaseSensitive": False}, u)
    return u


def urlencode(*parts):
    u = newid()
    act("is.workflow.actions.urlencode", {"WFEncodeMode": "Encode", "WFInput": tstr(*parts)}, u)
    return u


def getitem(listref, idxref):
    u = newid()
    act("is.workflow.actions.getitemfromlist", {"WFInput": att(listref), "WFItemSpecifier": "Item At Index",
                                                "WFItemIndex": att(idxref)}, u)
    return u


def getrandom(listref):
    u = newid()
    act("is.workflow.actions.getitemfromlist", {"WFInput": att(listref), "WFItemSpecifier": "Random Item"}, u)
    return u


def choose(listref, prompt):
    u = newid()
    act("is.workflow.actions.choosefromlist", {"WFInput": att(listref), "WFChooseFromListActionPrompt": prompt}, u)
    return u


def alert(title, *parts):
    act("is.workflow.actions.alert", {"WFAlertActionTitle": title, "WFAlertActionMessage": tstr(*parts),
                                      "WFAlertActionCancelButtonShown": False})


def exit_():
    act("is.workflow.actions.exit", {})


# ---- control flow ---------------------------------------------------------
def if_(code, ref, c, string=None, num=None):
    comment(c)
    gid = newid()
    p = {"GroupingIdentifier": gid, "WFControlFlowMode": 0, "WFCondition": code, "WFInput": cin(ref)}
    if string is not None:
        p["WFConditionalActionString"] = string
    if num is not None:
        p["WFNumberValue"] = num
    act("is.workflow.actions.conditional", p, newid())
    return gid


def else_(gid):
    act("is.workflow.actions.conditional", {"GroupingIdentifier": gid, "WFControlFlowMode": 1}, newid())


def endif(gid):
    act("is.workflow.actions.conditional", {"GroupingIdentifier": gid, "WFControlFlowMode": 2}, newid())


def repeat_count(n, c, body):
    comment(c)
    gid = newid()
    act("is.workflow.actions.repeat.count", {"GroupingIdentifier": gid, "WFControlFlowMode": 0, "WFRepeatCount": n},
        newid())
    body()
    act("is.workflow.actions.repeat.count", {"GroupingIdentifier": gid, "WFControlFlowMode": 2}, newid())


def repeat_each(ref, c, body):
    comment(c)
    gid = newid()
    act("is.workflow.actions.repeat.each", {"GroupingIdentifier": gid, "WFControlFlowMode": 0, "WFInput": att(ref)},
        newid())
    body()
    act("is.workflow.actions.repeat.each", {"GroupingIdentifier": gid, "WFControlFlowMode": 2}, newid())


def menu(prompt, items, bodies, c):
    comment(c)
    gid = newid()
    act("is.workflow.actions.choosefrommenu",
        {"GroupingIdentifier": gid, "WFControlFlowMode": 0, "WFMenuPrompt": prompt, "WFMenuItems": items}, newid())
    for title, fn in zip(items, bodies):
        act("is.workflow.actions.choosefrommenu",
            {"GroupingIdentifier": gid, "WFControlFlowMode": 1, "WFMenuItemTitle": title}, newid())
        fn()
    act("is.workflow.actions.choosefrommenu", {"GroupingIdentifier": gid, "WFControlFlowMode": 2}, newid())


# ---- reusable blocks ------------------------------------------------------
def encoded(*parts):
    """Text -> URL Encode -> '&', '+' and '?' safety net. Returns the last replace uuid.

    The URL Encode action may leave & + ? raw (they are legal in a URL query). In the play link a raw ? would end
    the path early, so each is put in as its percent escape.
    """
    ue = urlencode(*parts)
    r1 = repl(out(ue, "URL Encoded Text"), "&", "%26")
    r2 = repl(out(r1, "Updated Text"), "+", "%2B")
    r3 = repl(out(r2, "Updated Text"), "?", "%3F")
    return r3


def play_block():
    """Reads the Text variables 'File Path' and 'Base'; opens the web app's play link in Safari; stops."""
    note = ("- The link ends with a return address, so the page opens this Shortcut again when the video ends "
            "or the player is closed\n" if RETURN_TO_SHORTCUT else "")
    comment("- Path comes from the File Path variable\n- Each part is encoded once, then slashes are put back\n"
            "- The link is the box address, then /#/play/ and the path\n" + note +
            "- Open URL opens the link in Safari, where the KidsMedia web app plays the video")
    pe = encoded(var("File Path"))
    ps = repl(out(pe, "Updated Text"), "%2F", "/")
    link = text(var("Base"), "/#/play/", out(ps, "Updated Text"), RETURN_PARAMS)
    act("is.workflow.actions.openurl", {"WFInput": att(out(link, "Text"))}, newid())
    exit_()


def quality(src_ref, key):
    comment("- Bit rate is read from the chosen file\n- Twelve is subtracted so the check is greater than zero")
    b = getval(src_ref, key)
    x = math_op("-", out(b, "Dictionary Value"), "12")
    g = if_(2, out(x, "Calculation Result"), "- Input uses the result of the subtraction above\n"
            "- Condition checks whether the bit rate is over 12 Mbps", num="0")
    hi = text("High quality file (", out(b, "Dictionary Value"), " Mbps), may stutter on Wi-Fi.")
    setvar("Quality Note", out(hi, "Text"))
    else_(g)
    ok = text("Bit rate: ", out(b, "Dictionary Value"), " Mbps.")
    setvar("Quality Note", out(ok, "Text"))
    endif(g)


def detail_menu(c):
    def play():
        play_block()

    def back():
        act("is.workflow.actions.nothing", {})
    menu(tstr(var("Detail Text")), ["Play", "Back"], [play, back], c)


def movie_tail():
    """Expects the Movie variable."""
    f = getval(var("Movie"), "files.1.path")
    setvar("File Path", out(f, "Dictionary Value"))
    m = getval(var("Movie"), "files.1.durationMin")
    r = math_mod(out(m, "Dictionary Value"))
    d = math_op("-", out(m, "Dictionary Value"), out(r, "Calculation Result"))
    h = math_op("÷", out(d, "Calculation Result"), "60")
    rt = text(out(h, "Calculation Result"), "h ", out(r, "Calculation Result"), "m")
    rc = repl(out(rt, "Text"), r"^0h ", None, regex=True)
    setvar("Runtime", out(rc, "Updated Text"))
    quality(var("Movie"), "files.1.bitrateMbps")
    dt = text(var("Movie", "title"), " (", var("Movie", "year"), ") · ", var("Runtime"), "\n",
              var("Quality Note"))
    dc = repl(out(dt, "Text"), r" \((?:null)?\)", None, regex=True)
    setvar("Detail Text", out(dc, "Updated Text"))
    detail_menu("- Prompt shows the title, runtime and quality note\n- Play opens the video in the KidsMedia web app, Back returns")


# =========================== BUILD =========================================
PROMPT = ("Build an Apple Shortcut (KidsMedia) that retrieves the KidsMedia library listing from the Raspberry Pi "
          "appliance (http://kidsmedia.local/data/library.json, hotspot gateway as fallback), lets the user pick a "
          "title from a list with its metadata shown (Movies, TV Shows, Search, Random movie), shows details with a "
          "high-bit-rate note, and plays it in the KidsMedia web app by opening http://<box address>/#/play/<path> in "
          "Safari with the media path percent-encoded"
          + (", plus x-success and x-cancel links that run this Shortcut again." if RETURN_TO_SHORTCUT else "."))

comment("KidsMedia\n\nBrowse the KidsMedia box (a Raspberry Pi) and play a title in the KidsMedia web app.\n\n"
        "Menu: Movies, TV Shows, Search, Random movie.\n"
        "Every list line starts with its number (TV shows start with TV and a number) so the pick can be looked up.\n"
        "Details show the runtime and a note for high bit rate files, then Play or Back.\n\n"
        "Play opens the web app in Safari at the box address, and the page plays the video."
        + (" When the video ends or the player is closed, the page runs this Shortcut again." if RETURN_TO_SHORTCUT
           else "") + "\n\nNeeds: nothing to install. The web app is served by the box.")
comment("Shortcuts generated by Shortcuts Playground. May contain mistakes. Always check the shortcut's actions "
        "first.\n\nThis shortcut was created via the following user prompt:\n\n> " + PROMPT)

# ---- addresses and flags ----
comment("--- ADDRESS ---\nEdit the first Text action if the box uses another name or an IP address. "
        "The second Text action is the box's own Wi-Fi hotspot address (the usual NetworkManager gateway).")
t_home = text("http://kidsmedia.local")
setvar("Base", out(t_home, "Text"))
t_hot = text("http://10.42.0.1")
setvar("Hotspot Base", out(t_hot, "Text"))
t_zero = text("0")
for n in ("Picked", "Want Movies", "Want Shows", "Is Search", "Is Random", "Show Picked"):
    setvar(n, out(t_zero, "Text"))


# ---- main menu ----
def c_movies():
    o = text("1")
    setvar("Want Movies", out(o, "Text"))
    setvar("Picked", out(o, "Text"))


def c_tv():
    o = text("1")
    setvar("Want Shows", out(o, "Text"))
    setvar("Picked", out(o, "Text"))


def c_search():
    q = newid()
    act("is.workflow.actions.ask", {"WFAskActionPrompt": "Search movies and shows (part of a title or a year)",
                                    "WFInputType": "Text"}, q)
    setvar("Query", out(q, "Provided Input"))
    o = text("1")
    for n in ("Want Movies", "Want Shows", "Is Search", "Picked"):
        setvar(n, out(o, "Text"))


def c_random():
    o = text("1")
    setvar("Is Random", out(o, "Text"))
    setvar("Picked", out(o, "Text"))


def c_hot():
    setvar("Base", var("Hotspot Base"))


def menu_loop():
    g = if_(4, var("Picked"), "- Input uses the Picked flag\n- The menu shows only while nothing is picked", string="0")
    menu(tstr("KidsMedia\nBox address: ", var("Base")),
         ["Movies", "TV Shows", "Search", "Random movie", "Use hotspot address"],
         [c_movies, c_tv, c_search, c_random, c_hot],
         "- Prompt shows the current box address\n- Each case sets the flags that later steps read")
    endif(g)


comment("--- MAIN MENU ---")
repeat_count(3, "- Repeats so the hotspot choice can show the menu again\n- Later passes skip the menu once a pick is made",
             menu_loop)
g = if_(4, var("Picked"), "- Input uses the Picked flag\n- Condition checks that a menu choice was made", string="0")
alert("KidsMedia", "Nothing was chosen. Run the shortcut again.")
exit_()
endif(g)

# ---- fetch ----
comment("--- FETCH LIBRARY ---\nThe box answers with one JSON file. Shortcuts has no try and catch: if the box "
        "cannot be reached, Shortcuts shows its own error and stops.")
u_url = text(var("Base"), "/data/library.json")
u_get = newid()
act("is.workflow.actions.downloadurl", {"WFURL": tstr(out(u_url, "Text")), "WFHTTPMethod": "GET",
                                        "ShowHeaders": False}, u_get)
u_dict = newid()
act("is.workflow.actions.detect.dictionary", {"WFInput": att(out(u_get, "Contents of URL"))}, u_dict)
ver = getval(out(u_dict, "Dictionary"), "version")
vt = text(out(ver, "Dictionary Value"))
setvar("Version Text", out(vt, "Text"))
g = if_(5, var("Version Text"), "- Input uses the version text read from the reply\n"
        "- Condition checks the reply is a version 1 library", string="1")
alert("KidsMedia", "Is the KidsMedia box on? Try the hotspot. The reply from ", var("Base"),
      " was not a KidsMedia library (version ", var("Version Text"), ").")
exit_()
endif(g)
mv = getval(out(u_dict, "Dictionary"), "movies")
setvar("Movies", out(mv, "Dictionary Value"))
sh = getval(out(u_dict, "Dictionary"), "shows")
setvar("Shows", out(sh, "Dictionary Value"))

# ---- random movie ----
comment("--- RANDOM MOVIE ---")


def random_body():
    r = getrandom(var("Movies"))
    setvar("Movie", out(r, "Item from List"))
    movie_tail()


g = if_(4, var("Is Random"), "- Input uses the Is Random flag\n- Runs only when Random movie was chosen", string="1")
repeat_count(25, "- Each pass picks a new random movie\n- Back on the detail menu picks another", random_body)
exit_()
endif(g)

# ---- build lines ----
comment("--- BUILD THE LIST ---\nOne line per title. Movies keep the order the box sends (already A to Z "
        "without a leading The, A or An).")


def movie_loop():
    m = getval(var("Repeat Item"), "files.1.durationMin")
    r = math_mod(out(m, "Dictionary Value"))
    d = math_op("-", out(m, "Dictionary Value"), out(r, "Calculation Result"))
    h = math_op("÷", out(d, "Calculation Result"), "60")
    line = text(var("Repeat Index"), " · ", var("Repeat Item", "title"), " (", var("Repeat Item", "year"),
                ") · ", out(h, "Calculation Result"), "h ", out(r, "Calculation Result"), "m")
    appendvar("All Lines", out(line, "Text"))


def inner_season_loop():
    e = getval(var("Repeat Item 2"), "episodes")
    c = count(out(e, "Dictionary Value"))
    s = math_op(None, var("Show Total"), out(c, "Count"))
    setvar("Show Total", out(s, "Calculation Result"))


def show_loop():
    s = getval(var("Repeat Item"), "seasons")
    ns = count(out(s, "Dictionary Value"))
    z = number("0")
    setvar("Show Total", out(z, "Number"))
    repeat_each(out(s, "Dictionary Value"), "- Input uses the seasons of the show above\n"
                "- Each pass adds that season's episode count to Show Total", inner_season_loop)
    line = text("TV", var("Repeat Index"), " · ", var("Repeat Item", "title"), " · ", out(ns, "Count"),
                " seasons · ", var("Show Total"), " episodes")
    appendvar("All Lines", out(line, "Text"))


g = if_(4, var("Want Movies"), "- Input uses the Want Movies flag\n- Movie lines are built only when needed", string="1")
repeat_each(var("Movies"), "- Input uses the Movies list\n- Each pass adds a number, title, year and runtime line",
            movie_loop)
endif(g)
g = if_(4, var("Want Shows"), "- Input uses the Want Shows flag\n- Show lines are built only when needed", string="1")
repeat_each(var("Shows"), "- Input uses the Shows list\n- Each pass adds a TV line with season and episode counts",
            show_loop)
endif(g)

join = text(var("All Lines"))
c1 = repl(out(join, "Text"), r" \((?:null)?\)", None, regex=True)
c2 = repl(out(c1, "Updated Text"), r"(?<=· )0h ", None, regex=True)
c3 = repl(out(c2, "Updated Text"), " 1 seasons", " 1 season")
c4 = repl(out(c3, "Updated Text"), " 1 episodes", " 1 episode")
setvar("Lines Text", out(c4, "Updated Text"))

# ---- search filter or plain split ----
g = if_(4, var("Is Search"), "- Input uses the Is Search flag\n- Search keeps only lines whose title part matches", string="1")
q1 = repl(var("Query"), r"[\\.*+?^${}()|\[\]]", ".", regex=True)
pat = text(r"(?im)^(?:TV)?\d+ · [^·\n]*", out(q1, "Updated Text"), r"[^·\n]*·.*$")
mt = match(var("Lines Text"), out(pat, "Text"))
mcnt = count(out(mt, "Matches"))
g2 = if_(0, out(mcnt, "Count"), "- Input uses the number of matches above\n- Condition checks for no match at all", num="1")
alert("KidsMedia", "No title matches “", var("Query"), "”.")
exit_()
endif(g2)
setvar("Lines", out(mt, "Matches"))
else_(g)
sp = split(var("Lines Text"))
setvar("Lines", out(sp, "Split Text"))
endif(g)


# ---- show flow ----
def season_loop():
    e = getval(var("Repeat Item"), "episodes")
    c = count(out(e, "Dictionary Value"))
    line = text(var("Repeat Index"), " · ", var("Repeat Item", "name"), " · ", out(c, "Count"), " episodes")
    appendvar("Season Lines Raw", out(line, "Text"))


def episode_loop():
    line = text(var("Repeat Index"), " · ‹S", var("Season", "number"), "E", var("Repeat Item", "episode"),
                "‡", var("Repeat Item", "episodeEnd"),
                "› · ", var("Repeat Item", "title"), " · ", var("Repeat Item", "durationMin"), " min")
    appendvar("Episode Lines Raw", out(line, "Text"))


def episode_pick():
    pr = tstr(var("Show", "title"), " · ", var("Season", "name"))
    ch = choose(var("Episode Lines"), pr)
    setvar("Chosen", out(ch, "Chosen Item"))
    n = repl(var("Chosen"), r" · .*$", None, regex=True)
    ix = math_op(None, out(n, "Updated Text"), "0")
    it = getitem(var("Episodes"), out(ix, "Calculation Result"))
    setvar("Episode", out(it, "Item from List"))
    strip = repl(var("Chosen"), r"^\d+ · ", None, regex=True)
    f = getval(var("Episode"), "path")
    setvar("File Path", out(f, "Dictionary Value"))
    quality(var("Episode"), "bitrateMbps")
    dt = text(var("Show", "title"), " · ", var("Season", "name"), "\n", out(strip, "Updated Text"), "\n",
              var("Quality Note"))
    setvar("Detail Text", out(dt, "Text"))
    detail_menu("- Prompt shows the show, season, episode line and quality note\n"
                "- Play opens the video in the KidsMedia web app, Back returns to the episode list")


def show_flow():
    n = repl(var("Chosen"), r"^TV| · .*$", None, regex=True)
    ix = math_op(None, out(n, "Updated Text"), "0")
    it = getitem(var("Shows"), out(ix, "Calculation Result"))
    setvar("Show", out(it, "Item from List"))
    se = getval(var("Show"), "seasons")
    setvar("Seasons", out(se, "Dictionary Value"))
    repeat_each(var("Seasons"), "- Input uses the seasons of the chosen show\n- Each pass adds a numbered season line",
                season_loop)
    sj = text(var("Season Lines Raw"))
    sc1 = repl(out(sj, "Text"), " 1 episodes", " 1 episode")
    ssp = split(out(sc1, "Updated Text"))
    setvar("Season Lines", out(ssp, "Split Text"))
    sch = choose(var("Season Lines"), "Pick a season")
    setvar("Season Chosen", out(sch, "Chosen Item"))
    n2 = repl(var("Season Chosen"), r" · .*$", None, regex=True)
    ix2 = math_op(None, out(n2, "Updated Text"), "0")
    sit = getitem(var("Seasons"), out(ix2, "Calculation Result"))
    setvar("Season", out(sit, "Item from List"))
    ep = getval(var("Season"), "episodes")
    setvar("Episodes", out(ep, "Dictionary Value"))
    repeat_each(var("Episodes"), "- Input uses the episodes of the chosen season\n"
                "- Each pass adds a numbered S and E line with title and minutes", episode_loop)
    ej = text(var("Episode Lines Raw"))
    e1 = repl(out(ej, "Text"), r"‹S(?=E)", "‹", regex=True)
    e2 = repl(out(e1, "Updated Text"), r"‹S(?=\dE)", "‹S0", regex=True)
    e3 = repl(out(e2, "Updated Text"), r"E(?=\d[‡›])", "E0", regex=True)
    e4 = repl(out(e3, "Updated Text"), r"E(?=[‡›])", None, regex=True)
    e4a = repl(out(e4, "Updated Text"), r"‡(?=\d›)", "-E0", regex=True)
    e4b = repl(out(e4a, "Updated Text"), r"‡(?=\d)", "-E", regex=True)
    e4c = repl(out(e4b, "Updated Text"), r"‡", None, regex=True)
    e5 = repl(out(e4c, "Updated Text"), r"‹› · ", None, regex=True)
    e5b = repl(out(e5, "Updated Text"), r"[‹›]", None, regex=True)
    e6 = repl(out(e5b, "Updated Text"), " 1 episodes", " 1 episode")
    esp = split(out(e6, "Updated Text"))
    setvar("Episode Lines", out(esp, "Split Text"))
    repeat_count(40, "- Each pass shows the episode list again after Back\n- Choosing Play stops the shortcut",
                 episode_pick)
    exit_()


# ---- browse loop ----
def browse():
    g0 = if_(4, var("Show Picked"), "- Input uses the Show Picked flag\n- Once a show is picked the remaining passes do nothing",
             string="0")
    ch = choose(var("Lines"), "Pick a title")
    setvar("Chosen", out(ch, "Chosen Item"))
    g = if_(8, var("Chosen"), "- Input uses the chosen line\n- Condition checks whether the line starts with TV", string="TV")
    one = text("1")
    setvar("Show Picked", out(one, "Text"))
    else_(g)
    n = repl(var("Chosen"), r" · .*$", None, regex=True)
    ix = math_op(None, out(n, "Updated Text"), "0")  # text to a true number for the index
    it = getitem(var("Movies"), out(ix, "Calculation Result"))
    setvar("Movie", out(it, "Item from List"))
    movie_tail()
    endif(g)
    endif(g0)


comment("--- PICK A TITLE ---")
repeat_count(40, "- Each pass shows the list again after Back\n- Choosing Play stops the shortcut", browse)

comment("--- SHOW FLOW ---\nRuns after the list loop so no list-building loop is nested inside another repeat.")
g = if_(4, var("Show Picked"), "- Input uses the Show Picked flag\n- Runs only when a TV show was picked", string="1")
show_flow()
endif(g)

doc = {
    "WFWorkflowActions": A,
    "WFWorkflowClientVersion": "2700.0.4",
    "WFWorkflowHasOutputFallback": False,
    "WFWorkflowIcon": {"WFWorkflowIconGlyphNumber": 61482, "WFWorkflowIconStartColor": 431817727},
    "WFWorkflowImportQuestions": [],
    "WFWorkflowInputContentItemClasses": [],
    "WFWorkflowMinimumClientVersion": 900,
    "WFWorkflowMinimumClientVersionString": "900",
    "WFWorkflowName": SHORTCUT_NAME,
    "WFWorkflowOutputContentItemClasses": [],
    "WFWorkflowTypes": [],
}
with open(OUT, "wb") as f:
    f.write(plistlib.dumps(doc, fmt=plistlib.FMT_XML, sort_keys=True))
print("actions=%d out=%s" % (len(A), OUT))
