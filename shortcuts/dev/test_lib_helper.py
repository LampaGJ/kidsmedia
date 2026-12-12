#!/usr/bin/env python3
"""Offline checks of the KidsMediaLib helper and of tools/shortcuts-lib.sh (no Shortcuts.app, no device, no network).

usage: python3 -I shortcuts/dev/test_lib_helper.py
It checks, on shortcuts/dev/lib-helper/KidsMediaLib.xml (what gen_lib_helper.py writes):
  1. the generator is deterministic: two runs write byte-identical files, equal to the committed XML;
  2. every Shortcuts-app action is com.apple.shortcuts.<Action> with an AppIntentDescriptor naming the same action, the action is
     in the extraction copy claudedocs/research/2026-12-11-shortcuts-app-actions/actions.json, and each parameter key is one the
     extraction lists for it (plus UUID, AppIntentDescriptor and OpenWhenRun);
  3. the dispatch: one If on Op for each of create, folder, share, delete, rename, move, each holding its own action and ending
     in Stop and Output;
  4. the exact-name guard: create and folder run before the walk of Get My Shortcuts, every other library action sits inside the
     If CountText Is "1" block that follows the Count of the matches, and its Otherwise holds the ERROR: text;
  5. the shell command: the payload each op builds with --dry-run, and that a bad attribute or a tab in a name exits 2.
Exit code 0 when every check holds.
"""
import json
import os
import plistlib
import subprocess
import sys
import tempfile

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.abspath(os.path.join(HERE, "..", ".."))
XML = os.path.join(HERE, "lib-helper", "KidsMediaLib.xml")
GEN = os.path.join(HERE, "gen_lib_helper.py")
SH = os.path.join(ROOT, "tools", "shortcuts-lib.sh")
ACTIONS = os.path.join(ROOT, "claudedocs", "research", "2026-12-11-shortcuts-app-actions", "actions.json")

CHECKS = [0, 0]  # run, failed


def check(cond, what):
    CHECKS[0] += 1
    if not cond:
        CHECKS[1] += 1
        print("FAIL", what)


# 1. deterministic
with tempfile.TemporaryDirectory() as d:
    a, b = os.path.join(d, "a.xml"), os.path.join(d, "b.xml")
    for out in (a, b):
        subprocess.run([sys.executable, "-I", GEN, out], check=True, capture_output=True)
    ba, bb, bc = open(a, "rb").read(), open(b, "rb").read(), open(XML, "rb").read()
    check(ba == bb, "two generator runs write different bytes")
    check(ba == bc, "the committed KidsMediaLib.xml is not what the generator writes now")

doc = plistlib.load(open(XML, "rb"))
acts = doc["WFWorkflowActions"]
check(doc["WFWorkflowName"] == "KidsMediaLib", "the Shortcut is not named KidsMediaLib")

# 2. identifiers and parameters against the extraction
ext = {x["id"]: x for x in json.load(open(ACTIONS))["actions"]}
check(len(ext) == 15, "the extraction copy does not hold 15 actions")
used = set()
uuids = []
for a_ in acts:
    ident = a_["WFWorkflowActionIdentifier"]
    p = a_["WFWorkflowActionParameters"]
    if "UUID" in p:
        uuids.append(p["UUID"])
    if not ident.startswith("com.apple.shortcuts."):
        continue
    name = ident.split(".")[-1]
    used.add(name)
    check(name in ext, "%s is not in the extraction" % name)
    d = p.get("AppIntentDescriptor", {})
    check(d.get("AppIntentIdentifier") == name and d.get("BundleIdentifier") == "com.apple.shortcuts",
          "%s has no matching AppIntentDescriptor" % name)
    allowed = {x["name"] for x in ext[name]["parameters"]} | {"UUID", "AppIntentDescriptor", "OpenWhenRun"}
    check(set(p) <= allowed, "%s holds parameter keys the extraction does not list: %s" % (name, sorted(set(p) - allowed)))
EXPECTED = {"CreateWorkflowAction", "CreateFolderAction", "CreateShortcutiCloudLinkAction", "DeleteWorkflowAction",
            "RenameShortcutAction", "MoveShortcutToFolderAction"}
check(used == EXPECTED, "the Shortcuts-app actions used are %s, expected %s" % (sorted(used), sorted(EXPECTED)))
check(len(uuids) == len(set(uuids)), "a UUID is used twice")
check(all(len(set(u.replace("-", ""))) > 4 for u in uuids), "a UUID repeats one character")

# walk the control flow: for each action the stack of open If groups
stack, info = [], []
for i, a_ in enumerate(acts):
    ident, p = a_["WFWorkflowActionIdentifier"], a_["WFWorkflowActionParameters"]
    if ident == "is.workflow.actions.conditional":
        mode = p["WFControlFlowMode"]
        if mode == 0:
            stack.append((p["GroupingIdentifier"], p.get("WFInput", {}).get("Variable", {}).get("Value", {}).get("VariableName"),
                          p.get("WFConditionalActionString"), "if"))
        elif mode == 1:
            g = stack.pop()
            stack.append((g[0], g[1], g[2], "else"))
        elif mode == 2:
            stack.pop()
    info.append((i, ident, p, list(stack)))
check(not stack, "an If is never closed")


def in_block(entry, var, literal, part="if"):
    return any(g[1] == var and g[2] == literal and g[3] == part for g in entry[3])


def actions_in(var, literal, part="if"):
    return [e for e in info if in_block(e, var, literal, part) and e[1] != "is.workflow.actions.conditional"]


# 3. dispatch: one block per op, its action inside, a Stop and Output last
want = {"create": "CreateWorkflowAction", "folder": "CreateFolderAction", "share": "CreateShortcutiCloudLinkAction",
        "delete": "DeleteWorkflowAction", "rename": "RenameShortcutAction", "move": "MoveShortcutToFolderAction"}
for op, action in want.items():
    body = [e for e in actions_in("Op", op) if e[3][-1][2] == op]  # directly in this op's block
    idents = [e[1] for e in body]
    check("com.apple.shortcuts." + action in idents, "op %s does not run %s" % (op, action))
    check(idents and idents[-1] == "is.workflow.actions.output", "op %s does not end in Stop and Output" % op)
    others = [i for i in idents if i.startswith("com.apple.shortcuts.") and i != "com.apple.shortcuts." + action]
    check(not others, "op %s also runs %s" % (op, others))
tests = [e for e in info if e[1] == "is.workflow.actions.conditional" and e[2]["WFControlFlowMode"] == 0
         and e[2].get("WFInput", {}).get("Variable", {}).get("Value", {}).get("VariableName") == "Op"]
check(sorted(e[2]["WFConditionalActionString"] for e in tests) == sorted(want), "the Op tests are not exactly the six ops")
check(all(e[2]["WFCondition"] == 4 for e in tests), "an Op test is not the exact test Is")

# 4. the exact-name guard
idx = {e[1] + ":" + str(e[0]): e for e in info}
walk = next(e[0] for e in info if e[1] == "is.workflow.actions.getmyworkflows")
count = next(e[0] for e in info if e[1] == "is.workflow.actions.count")
guard = next(e for e in info if e[1] == "is.workflow.actions.conditional" and e[2]["WFControlFlowMode"] == 0
             and e[2].get("WFConditionalActionString") == "1")
check(walk < count < guard[0], "the walk, the count and the guard are not in that order")
check(guard[2]["WFCondition"] == 4, "the guard is not the exact test Is 1")
check(guard[2]["WFInput"]["Variable"]["Value"]["VariableName"] == "CountText", "the guard does not test CountText")
for e in info:
    if e[1].startswith("com.apple.shortcuts."):
        name = e[1].split(".")[-1]
        if name in ("CreateWorkflowAction", "CreateFolderAction"):
            check(e[0] < walk, "%s runs after the walk of the library" % name)
        else:
            check(in_block(e, "CountText", "1", "if"), "%s is not inside the If CountText Is 1 block" % name)
            check(e[0] > guard[0], "%s comes before the guard" % name)
            check(e[2].get("shortcut", e[2].get("shortcuts", e[2].get("entities"))) == {
                "Value": {"Type": "Variable", "VariableName": "Match"}, "WFSerializationType": "WFTextTokenAttachment"},
                "%s does not act on the Match variable" % name)
otherwise = [e for e in info if in_block(e, "CountText", "1", "else") and e[1] == "is.workflow.actions.output"]
check(len(otherwise) == 1, "the Otherwise of the guard is not one Stop and Output")
if otherwise:
    s = otherwise[0][2]["WFOutput"]["Value"]["string"]
    check(s.startswith("ERROR: expected exactly 1 shortcut named "), "the Otherwise text does not start with ERROR:")
append = [e for e in info if e[1] == "is.workflow.actions.appendvariable"]
check(len(append) == 1 and append[0][2]["WFVariableName"] == "Match", "the Match variable is not filled by exactly one Add to Variable")
check(any(g[1] == "ItemName" and isinstance(g[2], dict) and g[2]["Value"]["attachmentsByRange"]["{0, 1}"]["VariableName"] == "Name"
          for g in append[0][3]), "Add to Variable is not inside If ItemName Is Name")

# 5. the shell command
def sh(*args):
    return subprocess.run(["bash", SH, *args], capture_output=True, text=True)


check(sh("--dry-run", "share", "X").stdout.count("payload: share\\tX\\t-\\t-") == 1, "dry-run share payload")
check("payload: delete\\tX\\t-\\t-" in sh("--dry-run", "delete", "X").stdout, "dry-run delete payload")
check("payload: rename\\tX\\tY\\t-" in sh("--dry-run", "rename", "X", "Y").stdout, "dry-run rename payload")
check("payload: move\\tX\\tF\\t-" in sh("--dry-run", "move", "X", "F").stdout, "dry-run move payload")
check("payload: create\\tX\\t-\\t-" in sh("--dry-run", "create", "X").stdout, "dry-run create payload")
check("payload: folder\\tX\\t-\\t-" in sh("--dry-run", "folder", "X").stdout, "dry-run folder payload")
check("payload: attrset\\tX\\tshowInShareSheet\\ton" in sh("--dry-run", "attrs", "set", "X", "showInShareSheet", "on").stdout,
      "dry-run attrs set payload")
check("guard  : existing" in sh("--dry-run", "delete", "X").stdout, "dry-run delete does not name the exact-name guard")
check(sh("--dry-run", "attrs", "get", "X", "bogus").returncode == 2, "a bad attribute does not exit 2")
check("route  : tools/shortcuts-attrs.sh" in sh("--dry-run", "attrs", "get", "X", "quickActions").stdout, "dry-run attrs get does not name its route")
_r = sh("attrs", "set", "Not A KidsMedia Name", "quickActions", "on")  # refused before the library is opened
check(_r.returncode == 1 and "KidsMedia" in _r.stderr, "attrs set on a name that does not start with KidsMedia is not refused")
check(sh("--dry-run", "delete", "a\tb").returncode == 2, "a tab in a name does not exit 2")
check(sh("--dry-run", "delete", "").returncode == 2, "an empty name does not exit 2")
check(sh("--dry-run", "delete").returncode == 2, "delete with no name does not exit 2")
check(subprocess.run(["bash", "-n", SH]).returncode == 0, "bash -n tools/shortcuts-lib.sh")

print("%d checks, %d failed" % (CHECKS[0], CHECKS[1]))
sys.exit(1 if CHECKS[1] else 0)
