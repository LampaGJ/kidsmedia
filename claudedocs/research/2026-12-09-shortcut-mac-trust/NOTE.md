# KidsMediaSetup: the trust step on a Mac (2026-12-09)

## The ask (owner, 2026-12-09, verbatim)

- "tried doing this from macbook neo and after accepting the cert, the pi secure web page doesnt detect it"
- "can we update the shortcut to run the right xcallback on mac to load where we need to trust the cert?"
- "use shortcut action to determine device type and from there branch to the appropriate methods"

## Measured cause (MacBook Neo, macOS 27.2.1)

The profile installed and "KidsMedia Local CA" sits in the login keychain, but its SSL trust setting is `Unspecified`, so
`security verify-cert -p ssl` on the Pi's certificate gives CSSMERR_TP_NOT_TRUSTED. On a Mac the grown-up must open Keychain
Access, find the CA, expand Trust and set Secure Sockets Layer (SSL) to Always Trust. The iPad page for the same step
(Settings > General > About > Certificate Trust Settings) was already what the `trust` text opened.

## What changed

The `trust` text mode now asks the device what it is, once, and branches on the answer. 93 actions became 114 (21 added).

Inside the existing `If Mode is trust`, before the old Open URL:

1. Get Device Details (Device Model), the only one in the Shortcut.
2. Text holding that answer, Set Variable `Device Model` (the same Text, Set Variable, compare pattern as `Mode`).
3. Text `iPhone`, Set Variable `DeviceKind` (the default, so DeviceKind is set on every path).
4. If `Device Model` contains `Mac` (code 99): Text `Mac`, Set Variable `DeviceKind`.
5. If `Device Model` contains `iPad` (code 99): Text `iPad`, Set Variable `DeviceKind`.
6. If `DeviceKind` is `Mac` (code 4): Open App on Keychain Access (`com.apple.keychainaccess`).
   Otherwise: the existing Open URL on the Settings About link (same UUID, same parameters, moved into the Otherwise).

After the End If, unchanged and shared by every device: the two Get Contents of URL calls and Stop and Output `trust`.
Every compare field is a literal string and every If tests a named variable that keeps a Text.

All 93 original actions are kept, in order, with their UUIDs (the transplant script asserts each one is identical to the source).
Only three of them changed, all Comments: index 0 (a remix line on top of the old description), index 1 (the plugin's
"Remixed via /shortcuts-playground:remix." note) and the comment above the trust If. The source diff is 404 lines added and
5 removed (those three Comments' text).

Files: `shortcuts/dev/gen_secure_setup.py` (source of truth), `shortcuts/KidsMediaSetup.xml`,
`shortcuts/KidsMediaSetup.shortcut`, `web/ca/KidsMediaSetup.shortcut` (byte copy), `shortcuts/dev/test_kidsmedia.py`,
`shortcuts/README.md`. Nothing else under `web/` or `rootfs/`.

## Decisions

- **Default then override, not nested Otherwise.** The repo's check "no variable is read before it is set, on any path"
  accepts a default set in the enclosing block, and rejects a variable set only inside branches.
- **No System Settings Profiles pane step.** It would be a URL action, a Set Variable, an Open URL and a sixth allowed URL, so not
  one extra action, and trust is not set in that pane. It also adds a second app launch and an unverified deep link.
- **No Run Shell Script, no `security add-trusted-cert`, no alert.** As briefed. Tests now assert none of them is present.
- **No Console logging added.** The generator's own prompt record says "No Console app", the README says the owner's devices
  have none, and a test (`every action is a built-in Shortcuts action`) enforces it. Adding Logger actions would make every mode
  depend on an app the owner does not have.
- **The walkthrough (run by hand) is not changed.** It is the iPad's guide. Only the page-driven `trust` text is device-aware.
- **Contains, not Is, for the model.** A Mac that answers a longer name (for example "MacBook Neo") still matches. An unknown
  answer takes the iPad and iPhone path, which is the behaviour from before.

## Verified here (offline)

- `python3 -I shortcuts/dev/test_kidsmedia.py shortcuts/KidsMedia.xml /tmp/km-site`: 654 checks, 0 failed (569 before; +85).
  Real fixture: 652 (567 before). `--no-return`: 628 (543 before). All 0 failed. The generator-parity check passes (the XML is
  what the generator writes, UUIDs aside).
- `node --test tests/lib.test.mjs`: 188 tests, 188 pass, 0 fail (186 was the floor). It includes the byte-identity test of the
  `web/ca` copy.
- `validate-shortcut` passes on the default, `--target-platform ios` and `--target-macos 27` targets; `plutil -lint` OK;
  `reply_tests.py`: 0 hits; no placeholder UUIDs.
- The signed file is an Apple Encrypted Archive (AEA1), signing mode `anyone`.

## NOT verified (needs a real Mac, and an iPad to import)

The one thing only a Mac can confirm: that **Open App launches Keychain Access from a Shortcut run through the web page's
`shortcuts://` link.**

Also unverified, all listed in `shortcuts/README.md`: the Open App descriptor and bundle id on macOS (no export in the plugin
holds the action; the bundle id is Apple's, written from knowledge, not read from a Mac); what Device Model answers on a Mac,
an iPad and an iPhone; the `WFDeviceDetail` serialization (ToolKit v78 names the key and the value, no export holds the
action); that an iPad imports a Shortcut holding an Open App for a Mac-only app; and what a Mac shows when the https call in
`trust` fails while Keychain Access is open (it comes last and fails while trust is off, the same as on an iPad).
