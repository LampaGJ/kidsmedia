# Reaching Shortcuts.app's actions without UI scripting: a static pass

Owner, 2026-12-12, verbatim (the slash command `/mcp__rea__prepare_bounded_process_capture` split the sentence into form fields; it is read here as one sentence): "shortcuts.app as second route to activate resources/commands WITHOUT relying on ui scripting". Issue #100. Builds on #98 and #99.

**Scope.** Static only: the #99 agent was driving the Shortcuts window, so nothing here launched Shortcuts, captured a process or touched the live library. Machine: macOS 27.0.1, Shortcuts 10.0. 12 probes (the budget); gaps are listed under Unknowns.

## Observations (command output or REA evidence)

- **App identity.** `Shortcuts.app` has `application-identifier` `com.apple.shortcuts` and the iCloud container `iCloud.is.workflow.my.workflows` with services `CloudDocuments` and `CloudKit` (`codesign -d --entitlements :-`). Its designated requirement is `identifier "com.apple.shortcuts" and anchor apple`.
- **URL schemes.** `shortcuts`, `shortcuts-production`, `workflow` and `is.workflow.app.url-scheme` (`CFBundleURLTypes`). The app binary holds the literal `shortcuts://create-shortcut`. Other URL commands live in frameworks inside the system cache and were not read.
- **The `shortcuts` command.** Links `IntentsCore`, `VoiceShortcutClient`, `WorkflowKit` and `libswiftIntents` (`otool -L`). It does not link `LinkServices` or `AppIntentsCLISupport`. Its designated requirement is `identifier "com.apple.shortcuts.ShortcutsCommandLine" and anchor apple`. `strings` found no literal about iCloud, share, delete, import or linkd in it.
- **linkd.** A user LaunchAgent, `/usr/libexec/linkd`, running. Its Mach services are `application-service`, `autoShortcut`, `cliSupport`, `constraints`, `extension`, `mediator`, `observationStatusRegistry`, `registry`, `suggestedentities`, `suggestions` and `transcript`, all under `com.apple.linkd.`. In the live domain `cliSupport` carries the flag `D` and its siblings carry `A`. What `D` means was not established.
- **linkd signature** (REA `inspect_signature`, evidence `ev_c8f2522b1daee9e5fb508910c6e1856bccd0eeeed99cd0d572e2118c52fb4267`). linkd holds `com.apple.linkd.registry`, `com.apple.private.appintents.connection`, `com.apple.private.appintents.exception.allow-foreign-bundle-identifiers` and `com.apple.private.appintents.extension-host`.
- **linkd's own gate** (REA `search_strings`, evidence `ev_5fcd6a7fc…`, address `0x1001e9eb0`): "Access denied: Overriding Bundle identifier '%s' is not authorized. The calling process must have both the %s entitlement set to true *and* the 'com.apple.private.appintents.allowed-bundle-identifiers' entitlement containing this bundle identifier '%s'." Other linkd strings: "checkOperationRestrictions: caller missing com.apple.linkd.registry entitlement", "Missing entitlement. Required to use the 'bundleIdentifier' parameter.".
- **`cliSupport` inside linkd.** A literal search for `cliSupport` in the linkd binary returned nothing (REA evidence `ev_010722d6db310f6c1ae139f5ffe68c6839e4db31d26a696207b95460066bd20e`, and `strings` agrees). The listener is therefore not in this binary's string table.
- **`AppIntentsCLISupport`.** The framework on disk holds only resources and a code signature; its code is in the system cache. It links `LinkServices`, `LinkMetadata` and `Intents` (`dyld_info`). Its classes cannot be listed from the cache.
- **Library files** in `~/Library/Shortcuts`: `Shortcuts.sqlite` (12,365,824 bytes) with a live write-ahead log (1,668,632 bytes), and `SecuredPreferences.plist` with exactly three keys. All three are `True` now: `WFAllowDeletingWithoutConfirmationKey`, `WFAllowSharingLargeAmountsOfDataKey`, `WFScriptingActionEnabledKey`. Who set them, and when, is not known.

## Inferences

1. **Running Shortcuts' intents through linkd is closed to an ordinary tool.** Executing an action under another app's bundle identifier needs two private entitlements in the caller. Private `com.apple.private.*` entitlements are restricted to Apple-signed code on a normal install (general platform knowledge; not tested here). Confidence: medium-high. Competing explanation: `cliSupport` could be a looser listener than the one the string guards. Its code was not read.
2. **The iCloud link itself is closed to outside callers.** The link is a record in the app's own CloudKit container, and only the app's signing identity holds that entitlement. Confidence: medium; not tested.
3. **Writing `Shortcuts.sqlite` directly is not a route.** The database is live, owned by the running app and synced through iCloud. A write could corrupt it or sync a bad state to the iPad. Confidence: high; that is the reason it was not opened.
4. **The URL scheme adds nothing new.** The commands read here (create-shortcut) and the ones already used by the page (run by name, with x-callback) run or open a shortcut. No evidence of a share or delete command. It is the same capability as `shortcuts run`. Confidence: medium; the other commands were not read.
5. **The three Advanced switches are not the lever for the Create iCloud Link alert.** All three are on, and the #99 agent still met that alert in its spike. Whether they were already on at the time is not known.

## Result

No entitlement-free, non-UI route to the 15 actions was found. The two routes that work stay as built in #99: run the helper shortcut with `shortcuts run`, and answer Apple's two prompts (the Privacy alert and the Create iCloud Link sheet) with the narrow accessibility watcher.

## Unknowns

- What the `D` flag on `cliSupport` means, which Apple tool uses that service, and what its listener checks.
- The URL commands implemented in `WorkflowKit` and `ActionKit` (cache code, not read).
- Whether the Privacy alert returns on a second run of the same signed helper, or whether the first Allow is remembered.
- Whether the three switches were on during the #99 spike.
- No live capture was run (by design, while #99 drove the app).

## One recommended next probe (after #99 reports)

Run the signed helper twice in a row through `shortcuts run` and record whether the Privacy alert shows on the second run. If Allow is remembered, the watcher drops from every run to the first, and the window is touched once per helper version. That decides whether anything more is worth building.
