#!/usr/bin/env python3
"""Generate the KidsMediaSetup Shortcut as an XML plist.

usage: python3 -I gen_secure_setup.py <out.xml>
Plain stdlib (plistlib, uuid). Reproducible, one source (issue #84): the same generator always writes the same bytes. Every
UUID is a version 5 UUID of the Shortcut name and the action's place in the build order, not a uuidgen draw, so two runs give
one hash (a test and shasum hold that). An edit that adds or removes an action moves the UUIDs after it: they name places in
the build, not lasting identities. They are real UUIDs, never one repeated character, which the validator rejects.

What it is for (issue #54). iOS cannot install a configuration profile, and cannot switch on full trust for a root
certificate, from a Shortcut: only an MDM can. So the Shortcut does the parts it can (open the profile download, open
Settings at the right page, tell the box what ran, check the result) and the grown-up does the taps.

The name. One word, KidsMediaSetup, with no space and no hyphen: in the plist, in the file names (KidsMediaSetup.xml and
KidsMediaSetup.shortcut) and in the page's call (name=KidsMediaSetup). iOS names an imported Shortcut after its FILE name,
not after the name inside the plist. The first build was "KidsMedia Secure Setup" inside and KidsMedia-Secure-Setup.shortcut
as a file; it imported under the hyphenated name, and the page's call with the spaced name matched nothing (owner's iPad
test, 2026-12-09). A word of letters only reads the same in a file name, a plist and a URL, with no encoding rule to break it.

Two ways to run it, chosen by the Shortcut Input (text), which is tested before anything is shown:
  1. Run by the /secure page with a short text. Five modes, no alert, no menu, each ends in Stop and Output:
       ping ........ tells the box the Shortcut ran, then outputs "pong": the page learns that it is installed
       profile ..... opens the profile on the box in Safari, tells the box, then outputs "profile"
       settings .... opens Settings at the profile install page (a link Apple does not document), tells the box, then
                     outputs "settings"
       trust ....... asks the device what it is (Get Device Details, once). A Mac opens Keychain Access, where the
                     certificate's trust is set; an iPad or iPhone opens Settings at About (same). Then it tells the box,
                     makes the https trust call, and outputs "trust" on every device
       certificate . the whole install trip in ONE run (issue #84, items 3 and 4; the only mode that waits): tells the box
                     the Shortcut ran (first, as ping does), opens the profile on the box in Safari, waits for the grown-up
                     to come back, asks the device what it is, then a Mac opens Keychain Access and an iPad or iPhone opens
                     Settings at the Profile Downloaded page, waits again, and outputs "certificate". See "The certificate
                     mode" below.
  2. Run by hand, with no input or any other text: the guided walkthrough (a menu, numbered steps, a check).
The page, not this Shortcut, shows the instructions in the four modes, and a Shortcut cannot tell whether a prefs: link
worked, so those modes have no fallback button: they open the link and end.

The modes read a Text copy of the Shortcut Input, never the Shortcut Input itself. Shortcuts stops a run with "Please choose
a value for each parameter in this action." for a string test on anything but a Text value (the plugin's REPLY_CONTRACT.md,
measured on a Detect Dictionary result; the same words come from an empty parameter and from a variable in an If compare
field). The four mode tests are string tests, and on a run from the Shortcuts app there is no input at all: nothing shows that
Shortcuts accepts a string test on that. So the first actions are Text (holding only the Shortcut Input), then Set Variable
"Mode", and each mode tests Mode. No input gives an empty Text that matches no mode, so the run goes on to the walkthrough.
A Text that holds only the Shortcut Input is the form the stopthemadness spike's STM Classify (proven on a phone) and a golden
export use; Text, Set Variable, then a compare with a literal is the pattern the plugin measured on a device.

The device gate (the owner, 2026-12-09: "tried doing this from macbook neo and after accepting the cert, the pi secure web
page doesnt detect it", then "use shortcut action to determine device type and from there branch to the appropriate
methods"). On a Mac, installing the profile is not enough. The CA lands in the login keychain with its SSL trust set to
Unspecified (measured on macOS 27.2.1: security verify-cert on the box's certificate gives CSSMERR_TP_NOT_TRUSTED). The
grown-up has to open Keychain Access, find KidsMedia Local CA, expand Trust and set Secure Sockets Layer (SSL) to Always
Trust. The iPad has its own page for this (Settings > General > About > Certificate Trust Settings). So the trust mode asks
the device what it is, once: Get Device Details (Device Model) goes into a Text, Set Variable keeps that Text as Device
Model, and DeviceKind is set from it. DeviceKind starts as iPhone, becomes Mac when the model contains "Mac" and iPad when it
contains "iPad". Setting the default first means DeviceKind is set on every path, which the test for "no variable is read
before it is set" needs. One If on DeviceKind (Is, against the literal Mac, on a variable that keeps a Text, like Mode) then
picks the way in. Mac: Open App on Keychain Access. Anything else: the Open URL on the Settings About link, the one action
the trust mode always had, moved into the Otherwise branch with its behaviour unchanged. Both branches leave the block and
go on to the same two calls to the box and the same Stop and Output, so the page gets its answer on every device. Not used,
on purpose: Run Shell Script and security add-trusted-cert (they need Allow Running Scripts and a password prompt), an alert
(the page carries the wording), and a System Settings Profiles pane link first (a second app launch and a second
undocumented link, and trust is not set there). The guided walkthrough is not changed: it is the iPad's by-hand guide.

No Console logging. The owner's devices have no Console app, so the Shortcut needs only Shortcuts and Safari. The build with
Console logger actions is in git history (commit 20cfc01).

Phoning home (the owner's addition to #54, 2026-12-09: "use any combination of js, shortcut, on-device shortcut via ssh
to pi etc"). The Shortcut tells the box what ran with plain Get Contents of URL calls, not SSH (that would put a Pi login
on the iPad). The box's state service answers:
  GET http://kidsmedia.local/state/v1/setup/seen?step=shortcut  the Shortcut ran on this device
  GET https://kidsmedia.local/state/v1/setup/seen?step=trust    trust is on. Completes only if the certificate is
                                                                 trusted. The reply is JSON {"v":1,"recorded":true}
  GET http://kidsmedia.local/state/v1/setup/profile             serves the profile and records the download; the
                                                                 profile steps use it (Open URL, not Get Contents)
Where the calls sit. Shortcuts has no try and catch (REPLY_CONTRACT.md): a failed call cannot be tolerated or skipped. It
stops the run with Shortcuts' own error (or the caller's error callback, when the page asked for one). Only a transport
failure counts (box off, no Wi-Fi, Local Network access refused, certificate not trusted); an HTTP error page such as a
404 is just a reply. So the calls are placed where a failure does the least harm:
- ping and the walkthrough make the call first. In ping a failure is the answer: the Shortcut is installed but cannot
  reach the box, and the error callback tells the page. The first call also brings up iOS's Local Network question while
  Shortcuts is in front. The walkthrough cannot finish without the box, so it stops at once, not after the taps.
- profile, settings and trust open their page FIRST and call after, so a failed call can never stop Safari or Settings
  from opening. A call after Open URL runs while Shortcuts is in the background: it may run late, or only when you come
  back to Shortcuts (not verified on a device).
- trust also makes the https call, after the other. While trust is still off, which is the usual case when this mode
  runs, that call fails and the run ends in Shortcuts' own error, always after Settings has opened. Pass no x-success and no
  x-error for profile, settings or trust: either one opens the page again at once and pulls Safari back over Settings.

The certificate mode (issue #84, option B, items 3 and 4; the owner's pace ruling, 2026-12-10: "lets take swags rather than
being totally by the book"). Before, the Certificate card took two page taps: a plain link for the profile download, then a
Shortcut run for Settings. One run of the text certificate does both, in this order:
  1. Get Contents of URL on the Seen Shortcut URL variable. FIRST, exactly as in ping: a run that starts is always
     recorded (#64), and a box that cannot be reached stops the run here, before anything opens (the page gets x-error, and
     the box could not serve the profile anyway).
  2. Open URL on the Profile URL variable: Safari fetches the profile with the right Content-Type and asks the grown-up to
     allow the download (an iOS prompt: it cannot be removed). The box records the download itself when Safari fetches it
     (tools/state_service.py setup_file records "profile" on a GET), so there is no new ping and no new step name.
  3. Wait to Return. Without it the next Open URL would run at once and Settings would open before the grown-up has tapped
     Allow, when there is no Profile Downloaded page yet. Wait to Return is the action Shortcuts has for pausing a run while
     another app is open. The grown-up taps Allow, then Close, then the Shortcuts link at the top left of the status bar.
  4. The device block (the same one trust uses: Get Device Details, a Text, DeviceKind), then one If on DeviceKind. A Mac
     opens Keychain Access (the existing Mac branch). An iPad or iPhone opens Settings at the Profile Downloaded page (the
     link the settings mode uses). Each branch ends in its own Wait to Return, so the next action, and with it the page's
     x-success, waits until the grown-up has installed the profile and is back in Shortcuts.
  5. Stop and Output certificate. When the page passed x-success, Shortcuts opens it now with ?result=certificate: the way
     back to the page. When it passed none, the run ends and the grown-up stays in Shortcuts ("Do Nothing": no result sheet).
The Mac. The profile download is kept on a Mac: Safari on macOS takes the same address, and macOS then shows the profile for
installing in System Settings (not verified here). The Mac keeps its Keychain Access branch, now after the profile and the
first Wait to Return, which is the right order: Keychain Access shows the KidsMedia Local CA only once the profile is
installed, the Shortcut cannot know when that is, and the Wait is where the grown-up installs it. A Mac has no prefs: links,
so it never opens one.
What it leaves out. The trust switch on an iPad or iPhone (Settings > General > About > Certificate Trust Settings) is still
the trust mode's: the page runs it once the profile is in. This mode makes no https trust call: that call fails while trust
is off, and trust is always off at this point.
Confirmations (item 4). No action in any text mode asks the grown-up anything: no alert, menu, Ask for Input, Show Result or
notification (a test holds that), and Stop and Output says "Do Nothing" so no result sheet appears. What a certificate run
can still show is iOS's own, and the Shortcut cannot remove it: Safari's "Open in Shortcuts?" when the page starts the run,
the local network question on the first request, Safari's profile Allow and Close, and Settings' own Install steps. The two
Wait to Return pauses are not prompts, but each needs the grown-up to come back to Shortcuts. None of this is verified on a
device: whether iOS accepts the Open URL chain, whether the profile prompt shows before Settings opens, and the real tap
count are all device-only.

Calling it from a web page. Lessons from the stopthemadness spike (its claudedocs/research/2026-12-06-shortcuts-roundtrip/
findings.md), which ran a text-in, text-out Shortcut from page JS on macOS and on an iPhone:
- The page navigates to  shortcuts://x-callback-url/run-shortcut?name=KidsMediaSetup&input=text&text=<mode>&x-success=<url>&x-error=<url>
  Shortcuts runs and opens x-success with the output appended as ?result= (URL-encoded). x-error adds ?errorMessage= and
  ?errorCode=.
- A name with a space must be written %20; URLSearchParams writes "+", which the scheme does not decode, so the name then
  matches nothing and NOTHING happens, with no error callback. KidsMediaSetup has no space, so neither can bite. A missing
  Shortcut still cannot be told from x-error alone: a page that left for a ping and came back with no ?result= and no
  ?errorMessage= should treat the Shortcut as missing.
- Safari is the reliable host: it asks "Open in Shortcuts?". Another default browser may swallow shortcuts:// with no prompt.
- It is a navigation round trip: the page reloads at x-success, so carry state across it (sessionStorage or the return URL).
  The x-success address must be reachable from the iPad (the box: kidsmedia.local), not 127.0.0.1.
- Sign with mode anyone so the file imports without a trust prompt.
- Every mode ends in Stop and Output, so x-success fires the moment the run ends (not verified on a device).
- certificate is the one mode to call WITH x-success and x-error. x-error fires if the first request fails (nothing has
  opened yet). x-success fires only after the second Wait to Return, so it brings the grown-up back to the page instead of
  pulling Safari over Settings. profile, settings and trust still take neither.
- The profile address no longer ends in .mobileconfig. Safari decides from the reply's Content-Type
  (application/x-apple-aspen-config), so the box has to send it.

Research notes (read before changing the flow):
- Shortcuts has no try and catch (REPLY_CONTRACT.md "What Shortcuts does to data" in the Shortcuts Playground plugin;
  shortcuts/README.md "Known limits"). A failed Get Contents of URL shows Shortcuts' own error and stops the run. The
  walkthrough's menu makes the check a choice, and the check is the last action of the setup path. Before each check an
  alert says what an error would mean.
- The documented way to turn an error into a branch is the x-error callback of the run-shortcut URL scheme, which the page
  uses (above); the walkthrough has no page to call back, so it does not.
- The check calls the box's trust address over https. A completed https request is the proof that the certificate is
  trusted, so the Shortcut does not compare the reply: the If only tests that the box sent some text back, on a Text copy of
  the reply (REPLY_CONTRACT.md rule 2 forbids a text test on a reply itself). The four mode Ifs compare the Mode variable, a
  Text copy of a typed value the caller sends, not a reply, so the rule does not touch them.

State table for the check (one branch per state):
  1. The request completes with some text ........ certificate trusted  -> "Secure mode is on" alert
  2. The request completes with no text ........... nothing to read      -> "Not trusted yet" alert (Otherwise branch)
  3. The request fails (untrusted certificate,
     box off, no Wi-Fi) ............................ Shortcuts stops with its own error. It cannot be caught; the
                                                   alert before the request tells the grown-up what an error means.

The two prefs: links are undocumented Settings deep links. Apple documents no link to the profile install screen. They
may open Settings on another page, or only on its first page, so every walkthrough step names the taps in words and has
a plain Open Settings button.

Stop and Output (is.workflow.actions.output) has keys WFOutput, WFNoOutputSurfaceBehavior and WFResponse in the bundled
ToolKit v78 summary, and no golden example. WFOutput is a text parameter there (type str), so the mode's word is written
as plain text, the way a typed value is written in every known-good text parameter. WFNoOutputSurfaceBehavior takes the raw
ids "Respond", "Do Nothing" or "Copy to Clipboard" (also from ToolKit); "Do Nothing" keeps a result sheet from appearing
when no caller takes the output. Input and output are declared as text, like the spike's Shortcut (WFStringContentItem).

Open App (is.workflow.actions.openapp): the ToolKit v78 summary names WFSelectedApp (an app descriptor with
BundleIdentifier, Name and TeamIdentifier, "0000000000" for Apple's own apps) and no WFAppIdentifier; the plugin's ACTIONS.md
documents WFAppIdentifier, an older key that exports still carry. Both are written. Wait to Return has no parameters.
Keychain Access (com.apple.keychainaccess) is written the same way as Settings, with the same "0000000000" team id. Get Device
Details (is.workflow.actions.getdevicedetails) has one key, WFDeviceDetail; the ToolKit v78 summary lists "Device Model"
among its 12 values and names iOS and macOS as its platforms. No export in the plugin holds the action.
"""
import plistlib
import sys
import uuid

OUT = sys.argv[1]
OBJ = "￼"
A = []
UUID_COUNT = [0]  # how many UUIDs newid() has given out: the action's place in the build order

# ---- settings: change here, run this script, validate, sign ---------------------------------------
SHORTCUT_NAME = "KidsMediaSetup"
# The addresses the Shortcut uses. Safari is sent only to PROFILE_URL; Get Contents of URL goes only to the two seen URLs.
SEEN_SHORTCUT_URL = "http://kidsmedia.local/state/v1/setup/seen?step=shortcut"
SEEN_TRUST_URL = "https://kidsmedia.local/state/v1/setup/seen?step=trust"
PROFILE_URL = "http://kidsmedia.local/state/v1/setup/profile"
# Undocumented Settings deep links (best effort, see the module notes).
PREFS_PROFILE_URL = "prefs:root=General&path=ManagedConfigurationList/PurgatoryInstallRequested"
PREFS_ABOUT_URL = "prefs:root=General&path=About"
SETTINGS_APP = "com.apple.Preferences"
# The five text modes, in the order they are tested, and what each outputs. The page sends the left word as the text.
MODES = ("ping", "profile", "settings", "trust", "certificate")
OUTPUT_OF = {"ping": "pong", "profile": "profile", "settings": "settings", "trust": "trust", "certificate": "certificate"}
# What each mode opens first (the name of the variable that holds the link); ping opens nothing, and certificate calls the box
# first (see certificate_run).
OPENS = {"ping": None, "profile": "Profile URL", "settings": "Settings Profile Link", "trust": "Settings About Link",
         "certificate": None}
# UUIDs are version 5, named by the Shortcut and the action's place in the build, so the generator is reproducible.
UUID_NAMESPACE = uuid.uuid5(uuid.NAMESPACE_DNS, "kidsmedia.local/shortcuts/gen_secure_setup")
SHORTCUT_INPUT = {"Type": "ExtensionInput"}  # the magic variable Shortcut Input, only ever put inside a Text
MODE_VAR = "Mode"  # the variable that holds the Text copy of the Shortcut Input
IS = 4  # WFCondition code for the text test "Is"
CONTAINS = 99  # WFCondition code for the text test "Contains"
# The trust mode's device gate (see device_kind). Keychain Access has no URL scheme, so Open App is the only way in.
KEYCHAIN_APP = "com.apple.keychainaccess"
MODEL_VAR = "Device Model"  # the variable that holds the Text copy of Get Device Details (Device Model)
KIND_VAR = "DeviceKind"  # Mac, iPad or iPhone: set from MODEL_VAR, then tested with Is

# ---- words the grown-up reads (plain and short) ----------------------------------------------------
MENU_PROMPT = ("KidsMediaSetup\n\nThis lets your iPad trust the KidsMedia box. It takes 3 steps. "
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

CHECK_NOTE = ("--- CHECK ---\n- Get Contents of URL uses the Seen Trust URL variable, an https address that answers "
              "only once the certificate is trusted\n"
              "- Shortcuts has no try and catch: if the certificate is not trusted yet, Shortcuts shows its own error "
              "and stops, so the alert before the request says what an error means\n"
              "- Text copies the reply so the If can test it")


def newid():
    """The next UUID: version 5 of the Shortcut name and the count so far, so the same build writes the same UUIDs."""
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


def open_keychain_access():
    act("is.workflow.actions.openapp",
        {"WFAppIdentifier": KEYCHAIN_APP,
         "WFSelectedApp": {"BundleIdentifier": KEYCHAIN_APP, "Name": "Keychain Access", "TeamIdentifier": "0000000000"}},
        newid())


def get_device_model():
    """Get Device Details with the detail Device Model. Its output goes only into a Text (see device_kind)."""
    u = newid()
    act("is.workflow.actions.getdevicedetails", {"WFDeviceDetail": "Device Model"}, u)
    return u


def wait_to_return():
    act("is.workflow.actions.waittoreturn", {}, newid())


def get_contents(url_ref):
    u = newid()
    act("is.workflow.actions.downloadurl", {"WFURL": tstr(url_ref), "WFHTTPMethod": "GET", "ShowHeaders": False}, u)
    return u


def phone_home(url_var):
    """Get Contents of URL on one of the box's address variables. Nothing reads the reply: the call only tells the box
    something. Shortcuts cannot skip a failed call (no try and catch), so see the module notes for where each one sits."""
    get_contents(var(url_var))


def stop_and_output(word):
    """Stop and Output with the word as plain text (WFOutput is a text parameter), no Text action before it. The run ends
    here. "Do Nothing" for nowhere to output: when no caller takes the output (the page may leave out x-success) no result
    sheet appears."""
    act("is.workflow.actions.output", {"WFOutput": word, "WFNoOutputSurfaceBehavior": "Do Nothing"}, newid())


# ---- control flow ---------------------------------------------------------
def if_(code, ref, c, literal=None):
    comment(c)
    gid = newid()
    p = {"GroupingIdentifier": gid, "WFControlFlowMode": 0, "WFCondition": code, "WFInput": cin(ref)}
    if literal is not None:
        p["WFConditionalActionString"] = literal
    act("is.workflow.actions.conditional", p, newid())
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
def mode_copy():
    """Text holding only the Shortcut Input, then Set Variable Mode. The only place the Shortcut Input is read. No input
    gives an empty Text, which matches no mode."""
    comment("--- MODE ---\n- Text holds the Shortcut Input, the text the /secure page sends (ping, profile, settings or "
            "trust), or nothing when you run the Shortcut by hand\n- Set Variable keeps that Text as Mode\n"
            "- Every test below is a test of Mode, a Text. Shortcuts stops with an error for a string test on anything "
            "that is not a Text, and nothing shows that it accepts one on a missing input\n"
            "- No input gives an empty Mode that matches no mode, so the guided walkthrough runs")
    setvar(MODE_VAR, out(text(SHORTCUT_INPUT), "Text"))


def device_kind():
    """Ask the device what it is, once, and keep the answer as DeviceKind: Mac, iPad or iPhone. Get Device Details (Device
    Model) goes into a Text, and Set Variable keeps that Text as Device Model: the Text, Set Variable, compare pattern that
    Mode uses. DeviceKind is set to iPhone first, the answer for a device that is neither, so it is set on every path; the
    two tests then change it to Mac or iPad when the model contains that word. Every test compares with a literal word."""
    comment("--- DEVICE ---\n- Get Device Details reads the Device Model, once\n- Text keeps it as text, and Set Variable "
            "keeps that Text as Device Model\n- DeviceKind starts as iPhone, the answer for any device that is neither a "
            "Mac nor an iPad\n- The two tests below change DeviceKind to Mac or iPad when the Device Model contains that word")
    setvar(MODEL_VAR, out(text(out(get_device_model(), "Device Details")), "Text"))
    setvar(KIND_VAR, out(text("iPhone"), "Text"))
    for word in ("Mac", "iPad"):
        g = if_(CONTAINS, var(MODEL_VAR), "- Input uses the Device Model text kept above\n- Condition checks whether it "
                "contains " + word + "\n- Then DeviceKind becomes " + word, word)
        setvar(KIND_VAR, out(text(word), "Text"))
        endif(g)


def open_trust_page():
    """The trust mode's way in to the place where trust is switched on, which depends on the device. One If on DeviceKind
    (Is, against a literal word, on a variable that keeps a Text). A Mac opens Keychain Access with Open App, which has no
    URL scheme. An iPad or iPhone opens the Settings About link, the one action the trust mode always had. Both leave this
    block and go on to the same calls to the box and the same Stop and Output."""
    device_kind()
    g = if_(IS, var(KIND_VAR), "- Input uses DeviceKind, a Text\n- A Mac opens Keychain Access, where the KidsMedia Local "
            "CA is set to Always Trust (Keychain Access has no link, so Open App is the way in)\n- An iPad or iPhone opens "
            "Settings at About (a link Apple does not document), as before\n- Both go on to the same calls to the box and "
            "the same Stop and Output", "Mac")
    open_keychain_access()
    else_(g)
    open_url(var(OPENS["trust"]))
    endif(g)


def open_install_page():
    """The certificate mode's second step, after the profile download and its Wait to Return. It asks the device (device_kind),
    then one If on DeviceKind (Is, against the literal Mac, on a variable that keeps a Text). A Mac opens Keychain Access with
    Open App, the existing Mac branch. An iPad, an iPhone or any other device opens the Settings link to the Profile Downloaded
    page. Each branch is followed by its own Wait to Return, so the run, and with it the page's x-success, waits until the
    grown-up has finished there and is back in Shortcuts."""
    device_kind()
    g = if_(IS, var(KIND_VAR), "- Input uses DeviceKind, a Text\n- A Mac opens Keychain Access, where the KidsMedia Local CA "
            "is set to Always Trust once the profile is installed (Keychain Access has no link, so Open App is the way in)\n"
            "- An iPad or iPhone opens Settings at the Profile Downloaded page, where Install is tapped (a link Apple does "
            "not document)\n- Each one is followed by Wait to Return, so the run waits until you are back in Shortcuts", "Mac")
    open_keychain_access()
    wait_to_return()
    else_(g)
    open_url(var("Settings Profile Link"))
    wait_to_return()
    endif(g)


def certificate_run():
    """The certificate mode's body, see "The certificate mode" in the module notes. The call to the box comes first, as in
    ping (a run that starts is always recorded, and an unreachable box stops it before anything opens). Then Open URL on the
    profile, then Wait to Return so the next open does not run before the grown-up has answered Safari, then
    open_install_page. Stop and Output comes from mode(), after this, so x-success waits for the last Wait to Return."""
    phone_home("Seen Shortcut URL")
    open_url(var("Profile URL"))
    wait_to_return()
    open_install_page()


def mode(word, c):
    """One text mode. If Mode is the word: ping tells the box first; the others open their link first and tell the box
    after, so a failed call cannot stop the page opening (the trust mode also makes the https call). Then Stop and Output.
    The trust mode opens its page through open_trust_page, which asks the device first. No alert, no menu, no Wait to
    Return, so the run ends in this branch and nothing below it runs. There is no fallback button, because a Shortcut
    cannot tell whether a prefs: link worked. The certificate mode is the exception that waits: see certificate_run."""
    g = if_(IS, var(MODE_VAR), c, word)
    if word == "ping":
        phone_home("Seen Shortcut URL")
    elif word == "certificate":
        certificate_run()
    else:
        if word == "trust":
            open_trust_page()
        else:
            open_url(var(OPENS[word]))
        phone_home("Seen Shortcut URL")
        if word == "trust":
            phone_home("Seen Trust URL")
    stop_and_output(OUTPUT_OF[word])
    endif(g)


def settings_step(prompt, deep_title, deep_var, c):
    """A menu that shows the step in words with two buttons: try a Settings deep link, or open the Settings app.
    Both wait for the grown-up to come back to Shortcuts."""
    def deep():
        open_url(var(deep_var))
        wait_to_return()

    def plain():
        open_settings()
        wait_to_return()
    menu(prompt, [deep_title, PLAIN_SETTINGS], [deep, plain], c)


def check(hint, on_text, off_text):
    """Hint alert, then the one https request, then one branch per state. See the state table in the module notes."""
    comment(CHECK_NOTE)
    alert(hint)
    got = get_contents(var("Seen Trust URL"))
    reply = text(out(got, "Contents of URL"))
    setvar("Trust Reply", out(reply, "Text"))
    g = if_(100, var("Trust Reply"), "- Input uses the reply text above\n"
            "- Condition checks that the box sent some text back, which proves the certificate is trusted")
    alert(on_text)
    else_(g)
    alert(off_text)
    endif(g)


def setup_path():
    comment("--- STEP 1 OF 3: DOWNLOAD THE PROFILE ---\n- Open URL uses the Profile URL variable, the profile on the "
            "box, which also records the download\n"
            "- Wait to Return pauses the Shortcut until you come back to it")
    alert(STEP1)
    open_url(var("Profile URL"))
    wait_to_return()
    comment("--- STEP 2 OF 3: INSTALL IT ---")
    settings_step(STEP2, DEEP_PROFILE, "Settings Profile Link",
                  "- Prompt shows step 2 in words, so you can finish by hand if Settings opens on another page\n"
                  "- Open the profile page tries a Settings link that Apple does not document\n"
                  "- Open Settings opens the Settings app on its own")
    comment("--- STEP 3 OF 3: TURN THE TRUST ON ---")
    settings_step(STEP3, DEEP_ABOUT, "Settings About Link",
                  "- Prompt shows step 3 in words, so you can finish by hand if Settings opens on another page\n"
                  "- Open the About page tries a Settings link that Apple does not document\n"
                  "- Open Settings opens the Settings app on its own")
    check(HINT_SETUP, ON_DONE, OFF_SETUP)


def check_path():
    check(HINT_CHECK, ON_ALREADY, OFF_CHECK)


# =========================== BUILD =========================================
PROMPT = ("Build an iPad Shortcut named KidsMediaSetup. iOS cannot install a profile or switch on trust from a "
          "Shortcut, so it opens the right pages, tells the box what ran, and checks the result. Run with the text ping "
          "it calls " + SEEN_SHORTCUT_URL + " with Get Contents of URL and outputs pong, and nothing else. Run with "
          "the text profile, settings or trust it opens that page first (the profile on the box, or Settings at its "
          "install page or its About page), then makes the same call, and outputs the word; trust also calls "
          + SEEN_TRUST_URL + "; no alert in those modes. Run with the text certificate it makes the first call, opens "
          "the profile on the box in Safari, waits for the grown-up to come back, then opens Keychain Access on a Mac or "
          "Settings at its Profile Downloaded page on an iPad or iPhone, waits again, and outputs certificate; no alert. "
          "Run with no input it makes the first call and then guides the "
          "grown-up: send Safari to " + PROFILE_URL + ", show the Settings steps (a best-effort Settings link and a "
          "plain Open Settings button for each), then call " + SEEN_TRUST_URL + ", which answers only while the "
          "certificate is trusted. Plain, short, kind wording. No secrets, no private key, no Console app.")

comment("KidsMediaSetup - Remixed from the previous KidsMediaSetup. A new text, certificate, does the install trip in one "
        "run: it tells the box, opens the profile in Safari, waits for you to come back, then opens Settings at Profile "
        "Downloaded (a Mac opens Keychain Access), waits again, and gives its answer back to the page. The other four "
        "texts are unchanged.\n\n"
        "Helps a grown-up make this iPad trust the KidsMedia box, so its secure (https) "
        "address works.\n\niOS does not let a Shortcut install the profile or switch on trust. You do the taps; the "
        "Shortcut opens the right page, tells the box what ran, and then checks the result.\n\nRun it by hand for the "
        "guided steps (a menu, 3 steps and a check). The KidsMedia /secure page runs it with a short text (ping, "
        "profile, settings, trust or certificate); then it does that one thing, asks nothing and gives its answer back to "
        "the page. The text certificate waits for you to come back to Shortcuts twice.\n\nNeeds: the KidsMedia box on the same Wi-Fi. The first time, iOS asks whether Shortcuts may use the "
        "local network. Say OK.")
comment("Shortcuts generated by Shortcuts Playground. May contain mistakes. Always check the shortcut's actions "
        "first.\n\nThis shortcut was created via the following user prompt:\n\n> " + PROMPT +
        "\n\nRemixed via /shortcuts-playground:remix.")

mode_copy()

comment("--- ADDRESSES ---\nThe only addresses this Shortcut uses. The box answers on kidsmedia.local. The two "
        "Settings links are not documented by Apple: Settings may open on another page.")
for name, value in (("Seen Shortcut URL", SEEN_SHORTCUT_URL), ("Seen Trust URL", SEEN_TRUST_URL),
                    ("Profile URL", PROFILE_URL), ("Settings Profile Link", PREFS_PROFILE_URL),
                    ("Settings About Link", PREFS_ABOUT_URL)):
    setvar(name, out(url_action(value), "URL"))

mode("ping", "--- TEXT MODE: ping ---\n- If Mode is ping, Get Contents of URL on the Seen Shortcut URL "
     "variable tells the box that the Shortcut ran\n- Then Stop and Output pong\n"
     "- No alert and no app opens. Shortcuts cannot skip a failed call, so a failure ends the run; that failure is the "
     "answer: this Shortcut cannot reach the box\n- Stop and Output ends the run, so nothing below runs")
mode("profile", "--- TEXT MODE: profile ---\n- If Mode is profile, Open URL sends Safari to the profile on "
     "the box, which records the download\n- Get Contents of URL on the Seen Shortcut URL variable comes after the Open "
     "URL, so a failed call cannot stop the page opening\n- Then Stop and Output profile\n"
     "- No alert: the page shows the instructions")
mode("settings", "--- TEXT MODE: settings ---\n- If Mode is settings, Open URL opens Settings at the "
     "profile install page (a link Apple does not document)\n- Then the same call as in profile, after the Open URL\n"
     "- Then Stop and Output settings\n- No alert and no fallback: a Shortcut cannot tell whether the link worked")
mode("trust", "--- TEXT MODE: trust ---\n- If Mode is trust, the Device block asks the device what it is, once\n"
     "- A Mac opens Keychain Access, where the trust is set. An iPad or iPhone opens Settings at About (a link Apple "
     "does not document)\n- Then the same call as in profile, then Get Contents of URL on the Seen Trust URL "
     "variable. That https call works only once the certificate is trusted, so it can fail here; it comes last, so it "
     "cannot stop the app opening\n- Then Stop and Output trust, the same on every device\n"
     "- No alert and no fallback, as for settings")
mode("certificate", "--- TEXT MODE: certificate ---\n- If Mode is certificate, Get Contents of URL on the Seen Shortcut URL "
     "variable comes first and tells the box that the Shortcut ran, as in ping. If the box cannot be reached the run stops "
     "here, before anything opens\n- Open URL sends Safari to the profile on the box, which records the download. Safari "
     "asks you to allow it: tap Allow, then Close\n- Wait to Return pauses the Shortcut until you come back to it, so "
     "Settings does not open before the profile is downloaded\n- The Device block asks the device what it is, once\n"
     "- A Mac opens Keychain Access. An iPad or iPhone opens Settings at the Profile Downloaded page (a link Apple does not "
     "document). Each one is followed by Wait to Return, so the run waits until you have finished there and are back in "
     "Shortcuts\n- Then Stop and Output certificate: the page's own link back opens now\n"
     "- No alert and no menu: the page shows the instructions")

comment("--- GUIDED WALKTHROUGH ---\nRuns when there is no input, or any other text.\n- Get Contents of URL on the Seen "
        "Shortcut URL variable comes first and tells the box that the Shortcut ran. If the box cannot be reached the "
        "walkthrough cannot finish, so it stops here, before the grown-up has done any taps")
phone_home("Seen Shortcut URL")
menu(MENU_PROMPT, [MENU_SETUP, MENU_CHECK], [setup_path, check_path],
     "- Prompt says what the Shortcut does\n- Set up secure mode shows 3 steps and then checks\n"
     "- Check secure mode only checks")

doc = {
    "WFWorkflowActions": A,
    "WFWorkflowClientVersion": "2700.0.4",
    "WFWorkflowHasOutputFallback": False,
    "WFWorkflowHasShortcutInputVariables": True,
    "WFWorkflowIcon": {"WFWorkflowIconGlyphNumber": 59770, "WFWorkflowIconStartColor": 4282601983},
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
