#!/usr/bin/env python3
"""Generate the KidsMedia Secure Setup Shortcut as an XML plist.

usage: python3 -I gen_secure_setup.py <out.xml>
Every UUID comes from the system uuidgen. Plain stdlib (plistlib, subprocess).

What it is for (issue #54). iOS cannot install a configuration profile, and cannot switch on full trust for a root
certificate, from a Shortcut: only an MDM can. So this Shortcut guides the grown-up through the taps and then checks the
result. The check is one Get Contents of URL on https://kidsmedia.local/healthz: it fails while the box's certificate is
not trusted and completes once it is.

Research notes (read before changing the flow):
- Shortcuts has no try and catch (REPLY_CONTRACT.md "What Shortcuts does to data" in the Shortcuts Playground plugin;
  shortcuts/README.md "Known limits"). A failed Get Contents of URL shows Shortcuts' own error and stops the run. So a
  check placed first would stop a fresh iPad before the guide starts. The menu at the top makes the check a choice, and
  the check is the last action of the setup path. Before each check an alert says what an error would mean.
- The one documented way to turn an error into a branch is the x-error callback of the run-shortcut URL scheme
  (URL_SCHEMES.md: it makes the Shortcut call itself). Nothing here can verify that off a device, so it is not used.
- The reply of /healthz is plain text, not a dictionary, so there is no key to read (REPLY_CONTRACT.md rule 2) and a
  text test on it is what that rule forbids. The Shortcut does not compare the reply with "ok". A completed https
  request is the proof that the certificate is trusted; the If only tests that the box sent some text back, and the
  reply is written to the log.

State table for the check (one branch and one Log Message per state):
  1. The request completes with some text ........ certificate trusted  -> "Secure mode is on" alert
  2. The request completes with no text ........... nothing to read      -> "Not trusted yet" alert (Otherwise branch)
  3. The request fails (untrusted certificate,
     box off, no Wi-Fi) ............................ Shortcuts stops with its own error. It cannot be caught; the
                                                   alert before the request tells the grown-up what an error means,
                                                   and the last log line is "Check".

The two prefs: links are undocumented Settings deep links. Apple documents no link to the profile install screen. They
may open Settings on another page, or only on its first page, so every step names the taps in words and every step has
a plain Open Settings button.
"""
import plistlib
import subprocess
import sys

OUT = sys.argv[1]
OBJ = "￼"
A = []

# ---- settings: change here, run this script, validate, sign ---------------------------------------
SHORTCUT_NAME = "KidsMedia Secure Setup"
# True: Start Logging, Log Device Details and Log Message actions from the Console app (com.alexhay.Console) are added,
# so a run that stopped on a device can be read afterwards. The Console app must be installed on the iPad.
# False: no logger actions; the Shortcut needs no other app.
LOGGING = True
# The addresses the Shortcut uses. The check fetches only HEALTH_URL; Safari is sent only to PROFILE_URL.
HEALTH_URL = "https://kidsmedia.local/healthz"
PROFILE_URL = "http://kidsmedia.local/ca/KidsMedia-Local-CA.mobileconfig"
# Undocumented Settings deep links (best effort, see the module notes).
PREFS_PROFILE_URL = "prefs:root=General&path=ManagedConfigurationList/PurgatoryInstallRequested"
PREFS_ABOUT_URL = "prefs:root=General&path=About"
SETTINGS_APP = "com.apple.Preferences"

# ---- words the grown-up reads (plain and short) ----------------------------------------------------
MENU_PROMPT = ("KidsMedia Secure Setup\n\nThis lets your iPad trust the KidsMedia box. It takes 3 steps. "
               "What would you like to do?")
MENU_SETUP, MENU_CHECK = "Set up secure mode", "Check secure mode"
STEP1 = ("Step 1 of 3: Download the profile. Safari will say a website is trying to download a configuration "
         "profile. Tap Allow, then Close.")
STEP2 = ("Step 2 of 3: Install it. In Settings tap Profile Downloaded at the top, then Install (top right), enter the "
         "passcode, tap Install twice, then Done. iOS says Not Signed: that is expected.")
STEP3 = ("Step 3 of 3: Turn the trust on. Settings > General > About > Certificate Trust Settings > switch on "
         "KidsMedia Local CA > Continue. This is the step people miss.")
DEEP_PROFILE, DEEP_ABOUT, PLAIN_SETTINGS = "Open the profile page", "Open the About page", "Open Settings"
HINT_SETUP = ("Checking now. If Shortcuts shows an error next, it is not trusted yet. Check step 3, then run this "
              "Shortcut again.")
HINT_CHECK = ("Checking now. If Shortcuts shows an error next, secure mode is not on yet. Run this Shortcut again "
              "and choose Set up secure mode.")
ON_ALREADY = "Secure mode is already on. Nothing to do."
ON_DONE = "Secure mode is on. You can now turn on Tilt and shake in the grown-ups settings."
OFF_SETUP = ("Not trusted yet. Check step 3: Settings > General > About > Certificate Trust Settings > KidsMedia "
             "Local CA must be switched on. Then run this Shortcut again.")
OFF_CHECK = "Secure mode is not on yet. Run this Shortcut again and choose Set up secure mode."

LOGGER_DESCRIPTOR = {"BundleIdentifier": "com.alexhay.Console", "Name": "Logger", "TeamIdentifier": "QRVYSKD5TN"}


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


# ---- simple actions -------------------------------------------------------
def comment(t):
    act("is.workflow.actions.comment", {"WFCommentActionText": t})


def url_action(value):
    u = newid()
    act("is.workflow.actions.url", {"WFURLActionURL": value}, u)
    return u


def text(*parts):
    u = newid()
    act("is.workflow.actions.gettext", {"WFTextActionText": tstr(*parts)}, u)
    return u


def setvar(name, ref):
    act("is.workflow.actions.setvariable", {"WFVariableName": name, "WFInput": att(ref)}, newid())


def alert(*parts):
    act("is.workflow.actions.alert", {"WFAlertActionTitle": SHORTCUT_NAME, "WFAlertActionMessage": tstr(*parts),
                                      "WFAlertActionCancelButtonShown": False})


def open_url(ref):
    act("is.workflow.actions.openurl", {"WFInput": att(ref)}, newid())


def open_settings():
    act("is.workflow.actions.openapp",
        {"WFAppIdentifier": SETTINGS_APP,
         "WFSelectedApp": {"BundleIdentifier": SETTINGS_APP, "Name": "Settings", "TeamIdentifier": "0000000000"}},
        newid())


def wait_to_return():
    act("is.workflow.actions.waittoreturn", {}, newid())


def get_contents(url_ref):
    u = newid()
    act("is.workflow.actions.downloadurl", {"WFURL": tstr(url_ref), "WFHTTPMethod": "GET", "ShowHeaders": False}, u)
    return u


# ---- Console logger actions (App Intents; no is.workflow.actions. prefix) --------------------------
def logger(intent, params=None):
    if not LOGGING:
        return
    d = dict(LOGGER_DESCRIPTOR)
    d["AppIntentIdentifier"] = intent
    p = {"AppIntentDescriptor": d}
    p.update(params or {})
    act("com.alexhay.Console." + intent, p, newid())


def log(title, *parts):
    logger("LogMessageIntent", {"title": title, "messages": tstr(*parts)})


# ---- control flow ---------------------------------------------------------
def if_(code, ref, c):
    comment(c)
    gid = newid()
    act("is.workflow.actions.conditional",
        {"GroupingIdentifier": gid, "WFControlFlowMode": 0, "WFCondition": code, "WFInput": cin(ref)}, newid())
    return gid


def else_(gid):
    act("is.workflow.actions.conditional", {"GroupingIdentifier": gid, "WFControlFlowMode": 1}, newid())


def endif(gid):
    act("is.workflow.actions.conditional", {"GroupingIdentifier": gid, "WFControlFlowMode": 2}, newid())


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


# ---- blocks ---------------------------------------------------------------
def settings_step(n, prompt, deep_title, deep_var, c):
    """A menu that shows the step in words with two buttons: try a Settings deep link, or open the Settings app.
    Both wait for the grown-up to come back to Shortcuts."""
    def deep():
        log("Step %d" % n, "Trying the Settings link: ", var(deep_var))
        open_url(var(deep_var))
        wait_to_return()

    def plain():
        log("Step %d" % n, "Opening the Settings app.")
        open_settings()
        wait_to_return()
    menu(prompt, [deep_title, PLAIN_SETTINGS], [deep, plain], c)
    log("Step %d done" % n, "Back in Shortcuts after Settings.")


def check(hint, on_text, off_text, c):
    """Hint alert, then the one https request, then one branch per state. See the state table in the module notes."""
    comment(c)
    alert(hint)
    log("Check", "Asking ", var("Health URL"))
    got = get_contents(var("Health URL"))
    reply = text(out(got, "Contents of URL"))
    setvar("Health Reply", out(reply, "Text"))
    log("Check reply", "Reply text: ", var("Health Reply"))
    g = if_(100, var("Health Reply"), "- Input uses the reply text above\n"
            "- Condition checks that the box sent some text back, which proves the certificate is trusted")
    log("Check result", "Trusted: the https request worked.")
    alert(on_text)
    else_(g)
    log("Check result", "Not trusted: the reply was empty.")
    alert(off_text)
    endif(g)


def setup_path():
    log("Menu", "Chose ", MENU_SETUP, ".")
    comment("--- STEP 1 OF 3: DOWNLOAD THE PROFILE ---\n- Open URL uses the Profile URL variable\n"
            "- Wait to Return pauses the Shortcut until you come back to it")
    alert(STEP1)
    log("Step 1", "Opening the profile link: ", var("Profile URL"))
    open_url(var("Profile URL"))
    wait_to_return()
    log("Step 1 done", "Back in Shortcuts after the profile link.")
    comment("--- STEP 2 OF 3: INSTALL IT ---")
    settings_step(2, STEP2, DEEP_PROFILE, "Settings Profile Link",
                  "- Prompt shows step 2 in words, so you can finish by hand if Settings opens on another page\n"
                  "- Open the profile page tries a Settings link that Apple does not document\n"
                  "- Open Settings opens the Settings app on its own")
    comment("--- STEP 3 OF 3: TURN THE TRUST ON ---")
    settings_step(3, STEP3, DEEP_ABOUT, "Settings About Link",
                  "- Prompt shows step 3 in words, so you can finish by hand if Settings opens on another page\n"
                  "- Open the About page tries a Settings link that Apple does not document\n"
                  "- Open Settings opens the Settings app on its own")
    check(HINT_SETUP, ON_DONE, OFF_SETUP,
          "--- CHECK ---\n- Get Contents of URL uses the Health URL variable\n"
          "- Shortcuts has no try and catch: if the certificate is not trusted yet, Shortcuts shows its own error "
          "and stops, so the alert before the request says what an error means\n"
          "- Text copies the reply so the If can test it")


def check_path():
    log("Menu", "Chose ", MENU_CHECK, ".")
    check(HINT_CHECK, ON_ALREADY, OFF_CHECK,
          "--- CHECK ---\n- Get Contents of URL uses the Health URL variable\n"
          "- Shortcuts has no try and catch: if the certificate is not trusted yet, Shortcuts shows its own error "
          "and stops, so the alert before the request says what an error means\n"
          "- Text copies the reply so the If can test it")


# =========================== BUILD =========================================
PROMPT = ("Build an iPad Shortcut named KidsMedia Secure Setup. iOS cannot install a profile or switch on trust from a "
          "Shortcut, so it guides the grown-up and checks the result: send Safari to " + PROFILE_URL + " for the "
          "profile download, show the Settings steps (a best-effort Settings link and a plain Open Settings "
          "button for each), then call " + HEALTH_URL + " with Get Contents of URL, which fails while the "
          "certificate is not trusted. Plain, short, kind wording. No secrets, no private key.")

comment("KidsMedia Secure Setup\n\nHelps a grown-up make this iPad trust the KidsMedia box, so its secure (https) "
        "address works.\n\niOS does not let a Shortcut install the profile or switch on trust. You do the taps; the "
        "Shortcut shows each step, opens the right page and then checks the result.\n\nMenu: Set up secure mode "
        "(3 steps and a check), or Check secure mode."
        + ("\n\nNeeds: the KidsMedia box on the same Wi-Fi, and the Console app (it keeps a log of the steps for "
           "fixing problems)." if LOGGING else "\n\nNeeds: the KidsMedia box on the same Wi-Fi."))
comment("Shortcuts generated by Shortcuts Playground. May contain mistakes. Always check the shortcut's actions "
        "first.\n\nThis shortcut was created via the following user prompt:\n\n> " + PROMPT)

logger("StartLoggingIntent")
logger("LogDeviceDetailsIntent")

comment("--- ADDRESSES ---\nThe only addresses this Shortcut uses. The box answers on kidsmedia.local. The two "
        "Settings links are not documented by Apple: Settings may open on another page.")
for name, value in (("Health URL", HEALTH_URL), ("Profile URL", PROFILE_URL),
                    ("Settings Profile Link", PREFS_PROFILE_URL), ("Settings About Link", PREFS_ABOUT_URL)):
    setvar(name, out(url_action(value), "URL"))
log("Start", SHORTCUT_NAME, " started.")

comment("--- MAIN MENU ---")
menu(MENU_PROMPT, [MENU_SETUP, MENU_CHECK], [setup_path, check_path],
     "- Prompt says what the Shortcut does\n- Set up secure mode shows 3 steps and then checks\n"
     "- Check secure mode only checks")

doc = {
    "WFWorkflowActions": A,
    "WFWorkflowClientVersion": "2700.0.4",
    "WFWorkflowHasOutputFallback": False,
    "WFWorkflowIcon": {"WFWorkflowIconGlyphNumber": 59770, "WFWorkflowIconStartColor": 4282601983},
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
