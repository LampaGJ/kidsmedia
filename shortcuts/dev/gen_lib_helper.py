#!/usr/bin/env python3
"""Generate the KidsMediaLib helper Shortcut as an XML plist.

usage: python3 -I gen_lib_helper.py <out.xml>      (the first argument is the OUTPUT path)
Plain stdlib (plistlib, uuid). Reproducible: every UUID is a version 5 UUID of the Shortcut name and the action's place in the
build, so the same generator always writes the same bytes (a test holds that).

What it is for. The `shortcuts` command can run, list, view and sign, and nothing more. The Shortcuts app itself ships 15 actions
of its own that manage the library (create an iCloud link, delete, rename, move, create a shortcut or a folder, read and set the
seven settings). This helper wraps the ones that matter behind ONE shortcut, so tools/shortcuts-lib.sh can run
    shortcuts run KidsMediaLib --input-path in.txt --output-path out.txt
The action identifiers and parameter names are read from
/System/Applications/Shortcuts.app/Contents/Resources/Metadata.appintents/extract.actionsdata
(copied to claudedocs/research/2026-12-11-shortcuts-app-actions/actions.json), never guessed from a display name.

Input: ONE text of four fields joined by tabs, always four (unused ones hold "-"):  op TAB name TAB arg2 TAB arg3
Output: ONE text. The result of the op, or a line that starts with "ERROR:". Every path ends in Stop and Output.

Ops (the Op field):
  create <name>              Create Shortcut (an empty shortcut with that name)
  folder <name>              Create Folder
  share <name>               Create iCloud Link for Shortcut; the link is left on the clipboard (tools/shortcuts-lib.sh reads it and puts the old clipboard back)
  delete <name>              Delete Shortcuts
  rename <name> <new>        Rename Shortcut
  move <name> <folder>       Move Shortcut (the folder is given as text and resolved by the folder query)
  attrget <name> <attr>      Get Shortcut Attributes; the output is the setting as text
  attrset <name> <attr> <on|off>   Set Shortcut Attributes (Turn, with the state)

The exact-name guard. Every op that acts on an existing shortcut first walks Get My Shortcuts, keeps each shortcut whose name Is
the given name, counts the matches, and goes on only when the count Is exactly 1. Any other count ends in
"ERROR: expected exactly 1 shortcut named ..." before any library action runs, so a name that is missing or that exists twice
changes nothing. create and folder act on no existing shortcut, so they run before the walk.
"""
import plistlib
import sys
import uuid

OUT = sys.argv[1]
SHORTCUT_NAME = "KidsMediaLib"
UUID_NAMESPACE = uuid.uuid5(uuid.NAMESPACE_DNS, "kidsmedia.local/shortcuts/gen_lib_helper")
UUID_COUNT = [0]
A = []
OBJ = "￼"  # the character a Text holds in place of each variable token
IS = 4  # WFCondition code for the text test "Is"

# The descriptor Shortcuts writes for an App Intents action of the Shortcuts app itself (bundle and team id of a system app).
APP = {"TeamIdentifier": "0000000000", "BundleIdentifier": "com.apple.shortcuts", "Name": "Shortcuts"}

# The seven settings: the ShortcutAttribute enum of the extraction (claudedocs/research/2026-12-11-shortcuts-app-actions/attributes.json).
ATTRIBUTES = ["receivesInputFromSearch", "showInShareSheet", "showOnWatch", "pinInMenuBar", "onScreenContent", "quickActions",
              "allowWhenLocked"]

# Get and Set Shortcut Attributes are refused at import on this build ("contains features not supported on this device", measured
# 2026-12-11 with every attribute, with and without the attribute parameter), so their branches are off until a shape imports.
WITH_ATTRIBUTES = False

OP, NAME, ARG2, ARG3, KEY, MATCH, COUNT = "Op", "Name", "Arg2", "Arg3", "Key", "Match", "CountText"


def newid():
    UUID_COUNT[0] += 1
    return str(uuid.uuid5(UUID_NAMESPACE, "%s/%d" % (SHORTCUT_NAME, UUID_COUNT[0]))).upper()


def u16(s):
    return len(s.encode("utf-16-le")) // 2


def act(ident, params=None, uid=None):
    p = dict(params or {})
    if uid:
        p["UUID"] = uid
    A.append({"WFWorkflowActionIdentifier": ident, "WFWorkflowActionParameters": p})
    return uid


def intent(name, params):
    """One App Intents action of the Shortcuts app; returns its UUID so a later action can take its output."""
    uid = newid()
    p = dict(params)
    p["AppIntentDescriptor"] = dict(APP, AppIntentIdentifier=name)
    act("com.apple.shortcuts." + name, p, uid)
    return uid


def out(uid, name):
    return {"OutputName": name, "OutputUUID": uid, "Type": "ActionOutput"}


def var(name):
    return {"Type": "Variable", "VariableName": name}


def att(ref):
    return {"Value": ref, "WFSerializationType": "WFTextTokenAttachment"}


def cin(ref):
    return {"Type": "Variable", "Variable": att(ref)}


def tstr(*parts):
    s, m = "", {}
    for p in parts:
        if isinstance(p, str):
            s += p
        else:
            m["{%d, 1}" % u16(s)] = p
            s += OBJ
    if not m:
        return s
    return {"Value": {"string": s, "attachmentsByRange": m}, "WFSerializationType": "WFTextTokenString"}


def text(*parts):
    u = newid()
    act("is.workflow.actions.gettext", {"WFTextActionText": tstr(*parts)}, u)
    return u


def setvar(name, ref):
    act("is.workflow.actions.setvariable", {"WFVariableName": name, "WFInput": att(ref)}, newid())


def stop(*parts):
    """Stop and Output with the text (every path of the helper ends here)."""
    act("is.workflow.actions.output", {"WFOutput": tstr(*parts), "WFNoOutputSurfaceBehavior": "Do Nothing"}, newid())


def if_(ref, literal):
    gid = newid()
    act("is.workflow.actions.conditional", {"GroupingIdentifier": gid, "WFControlFlowMode": 0, "WFCondition": IS,
                                            "WFInput": cin(ref), "WFConditionalActionString": literal}, newid())
    return gid


def else_(gid):
    act("is.workflow.actions.conditional", {"GroupingIdentifier": gid, "WFControlFlowMode": 1}, newid())


def endif(gid):
    act("is.workflow.actions.conditional", {"GroupingIdentifier": gid, "WFControlFlowMode": 2}, newid())


def comment(t):
    act("is.workflow.actions.comment", {"WFCommentActionText": t})


# ---- 1. read the four fields ----------------------------------------------------------------------------------------------
comment("--- KidsMediaLib ---\nInput: op TAB name TAB arg2 TAB arg3 (unused fields hold -). Output: one text, the result or a "
        "line that starts with ERROR:. Run by tools/shortcuts-lib.sh; see shortcuts/README.md.")
whole = text({"Type": "ExtensionInput"})
parts = newid()
act("is.workflow.actions.text.split", {"text": tstr(out(whole, "Text")), "WFTextSeparator": "Custom",
                                       "WFTextCustomSeparator": "\t"}, parts)
for i, vname in enumerate([OP, NAME, ARG2, ARG3], start=1):
    item = newid()
    act("is.workflow.actions.getitemfromlist", {"WFInput": att(out(parts, "Split Text")), "WFItemSpecifier": "Item At Index",
                                                "WFItemIndex": i}, item)
    setvar(vname, out(text(out(item, "Item from List")), "Text"))
setvar(KEY, out(text(var(OP), ":", var(ARG2), ":", var(ARG3)), "Text"))

# ---- 2. ops that act on no existing shortcut: they run before the name walk -----------------------------------------------------
g = if_(var(OP), "create")
made = intent("CreateWorkflowAction", {"name": tstr(var(NAME)), "OpenWhenRun": False})
stop("created: ", var(NAME))
endif(g)
g = if_(var(OP), "folder")
made = intent("CreateFolderAction", {"name": tstr(var(NAME)), "OpenWhenRun": False})
stop("folder created: ", var(NAME))
endif(g)

# ---- 3. the exact-name guard: walk the library, keep the exact matches, count them ----------------------------------------------
everything = newid()
act("is.workflow.actions.getmyworkflows", {}, everything)
each = newid()
act("is.workflow.actions.repeat.each", {"GroupingIdentifier": each, "WFControlFlowMode": 0,
                                        "WFInput": att(out(everything, "My Shortcuts"))}, newid())
item_name = text(var("Repeat Item"))
setvar("ItemName", out(item_name, "Text"))
gs = newid()
act("is.workflow.actions.conditional", {"GroupingIdentifier": gs, "WFControlFlowMode": 0, "WFCondition": IS,
                                        "WFInput": cin(var("ItemName")), "WFConditionalActionString": tstr(var(NAME))}, newid())
act("is.workflow.actions.appendvariable", {"WFVariableName": MATCH, "WFInput": att(var("Repeat Item"))}, newid())
endif(gs)
act("is.workflow.actions.repeat.each", {"GroupingIdentifier": each, "WFControlFlowMode": 2}, newid())
counted = newid()
act("is.workflow.actions.count", {"WFCountType": "Items", "WFInput": att(var(MATCH)), "Input": att(var(MATCH))}, counted)
setvar(COUNT, out(text(out(counted, "Count")), "Text"))

guard = if_(var(COUNT), "1")

# ---- 4. the ops that act on the one match; each ends in Stop and Output ---------------------------------------------------------
g = if_(var(OP), "share")
link = intent("CreateShortcutiCloudLinkAction", {"shortcut": att(var(MATCH))})
# The link is a URL item. Put in a Text it makes Shortcuts load the web page (a second and third Privacy alert, and the page text as
# the output), so the link goes to the clipboard as the item itself and the caller reads it there.
act("is.workflow.actions.setclipboard", {"WFInput": att(out(link, "iCloud Link"))}, newid())
stop("shared: ", var(NAME))
endif(g)

g = if_(var(OP), "delete")
intent("DeleteWorkflowAction", {"entities": att(var(MATCH))})
stop("deleted: ", var(NAME))
endif(g)

g = if_(var(OP), "rename")
intent("RenameShortcutAction", {"shortcut": att(var(MATCH)), "name": tstr(var(ARG2)), "OpenWhenRun": False})
stop("renamed: ", var(NAME), " to ", var(ARG2))
endif(g)

g = if_(var(OP), "move")
intent("MoveShortcutToFolderAction", {"shortcuts": att(var(MATCH)), "folder": att(var(ARG2)), "OpenWhenRun": False})
stop("moved: ", var(NAME), " to ", var(ARG2))
endif(g)

# Settings: the attribute is an enumeration, so each of the seven is its own literal branch (a variable in an enum parameter is
# not relied on). One flat test on Key (op:attr:state) per branch.
for attr in (ATTRIBUTES if WITH_ATTRIBUTES else []):
    g = if_(var(KEY), "attrget:%s:-" % attr)
    got = intent("GetShortcutAttributesAction", {"attribute": attr, "shortcut": att(var(MATCH))})
    stop(out(got, "Shortcut Attribute"))
    endif(g)
    for state_word, state in (("on", True), ("off", False)):
        g = if_(var(KEY), "attrset:%s:%s" % (attr, state_word))
        intent("SetShortcutAttributesAction", {"operation": "turn", "attribute": attr, "state": state,
                                               "shortcut": att(var(MATCH))})
        stop("set: ", var(NAME), " ", attr, " ", state_word)
        endif(g)

stop("ERROR: unknown op or attribute: ", var(KEY))
else_(guard)
stop("ERROR: expected exactly 1 shortcut named ", var(NAME), ", found ", var(COUNT), "; nothing was changed")
endif(guard)

doc = {
    "WFWorkflowActions": A,
    "WFWorkflowClientVersion": "2700.0.4",
    "WFWorkflowHasOutputFallback": False,
    "WFWorkflowHasShortcutInputVariables": True,
    "WFWorkflowIcon": {"WFWorkflowIconGlyphNumber": 61482, "WFWorkflowIconStartColor": 431817727},
    "WFWorkflowImportQuestions": [],
    "WFWorkflowInputContentItemClasses": ["WFStringContentItem"],
    "WFWorkflowMinimumClientVersion": 900,
    "WFWorkflowMinimumClientVersionString": "900",
    "WFWorkflowName": SHORTCUT_NAME,
    "WFWorkflowOutputContentItemClasses": ["WFStringContentItem"],
    "WFWorkflowTypes": [],
}
with open(OUT, "wb") as f:
    f.write(plistlib.dumps(doc, fmt=plistlib.FMT_XML, sort_keys=True))
print("actions=%d out=%s" % (len(A), OUT))
