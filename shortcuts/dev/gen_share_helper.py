#!/usr/bin/env python3
"""Generate the KidsMediaShare helper Shortcut as an XML plist.

usage: python3 -I gen_share_helper.py <out.xml>
The helper is run from the Mac command line by tools/share-shortcut-icloud.sh:
    shortcuts run KidsMediaShare --output-path link.txt
It searches the library for the fixed name SHARE_NAME (written into the search action as a literal: a variable token in the
search phrase made the action ask on screen), creates the iCloud link for the result with Shortcuts' own action
"Create iCloud Link for Shortcut", and outputs the link.
The two Shortcuts actions are App Intents of the Shortcuts app itself; their identifiers and parameter names are read from
/System/Applications/Shortcuts.app/Contents/Resources/Metadata.appintents/extract.actionsdata
(actions SearchShortcutsAction, parameter searchPhrase; CreateShortcutiCloudLinkAction, parameter shortcut).
Every UUID comes from the system uuidgen. Plain stdlib (plistlib, subprocess).
"""
import plistlib
import subprocess
import sys

OUT = sys.argv[1]
SHORTCUT_NAME = "KidsMediaShare"
SHARE_NAME = "KidsMediaSetup"  # the library Shortcut the helper shares
A = []

# The descriptor Shortcuts writes for an App Intents action. Bundle and intent names come from the extraction above;
# the team identifier of a system app is all zeros.
APP = {"TeamIdentifier": "0000000000", "BundleIdentifier": "com.apple.shortcuts", "Name": "Shortcuts"}


def newid():
    return subprocess.check_output(["uuidgen"], text=True).strip().upper()


def intent(name, params):
    """One Shortcuts App Intents action; returns its UUID so a later action can take its output."""
    uid = newid()
    p = dict(params)
    p["UUID"] = uid
    p["AppIntentDescriptor"] = dict(APP, AppIntentIdentifier=name)
    A.append({"WFWorkflowActionIdentifier": "com.apple.shortcuts." + name, "WFWorkflowActionParameters": p})
    return uid


def att(ref):
    return {"Value": ref, "WFSerializationType": "WFTextTokenAttachment"}


def out(uid, name):
    return {"OutputName": name, "OutputUUID": uid, "Type": "ActionOutput"}


found = intent("SearchShortcutsAction", {"searchPhrase": SHARE_NAME})
link = intent("CreateShortcutiCloudLinkAction", {"shortcut": att(out(found, "Shortcuts"))})
A.append({"WFWorkflowActionIdentifier": "is.workflow.actions.output",
          "WFWorkflowActionParameters": {"WFOutput": att(out(link, "iCloud Link")), "UUID": newid()}})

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
    "WFWorkflowOutputContentItemClasses": ["WFStringContentItem"],
    "WFWorkflowTypes": [],
}
with open(OUT, "wb") as f:
    f.write(plistlib.dumps(doc, fmt=plistlib.FMT_XML, sort_keys=True))
print("actions=%d out=%s" % (len(A), OUT))
