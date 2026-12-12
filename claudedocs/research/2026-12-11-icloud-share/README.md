# Share KidsMediaSetup to iCloud by scripting the Shortcuts app (2026-12-11)

Observed on macOS 27.0.1 (build 26A434), Shortcuts 10.0, the app's own `extract.actionsdata` generator `xcode-tools 27A200c`. One thing that would break it: a Shortcuts update that renames the AX identifiers or titles listed below (the script exits 5 with the missing name).

## Status (second attempt, 2026-12-11 18:49 to 18:57)

| Step | Result |
|---|---|
| Preflight, dry-run (with and without a library copy), delete of an exact-name copy, import | work (`dry-run.json`, `dry-run-clean-library.json`) |
| Share, Copy iCloud Link, sheet Share, link on the pasteboard | works: link at t = 1 s after the sheet's Share (`probe-share-30s.json`) |
| Liveness, record API, library copy present, just deleted, +20 s | HTTP 200, `fields.name.value` = KidsMediaSetup, `deleted` false, each time (`liveness-manual.txt`, run summaries) |
| Real run 1 | link `https://www.icloud.com/shortcuts/9a1bf49d440148789420d29653da9eb1`; every step passed; the script then failed only at its own test-output check (the reporter prints `ℹ fail 0` outside TAP mode; the suite was 289 pass, 0 fail); fixed by `--test-reporter=tap` (`run1-real.json`, `.log`) |
| Real run 2 (library clean, so the "no old copy" path) | exit 0, 84 s, link `https://www.icloud.com/shortcuts/a960648be5fe4586895fa101d514c168`, 289 tests pass, line recorded (`run2-real.json`, `.log`) |
| Links made in total | three (the manual probe `1699d5a698504e6cbeefa9e9d0ce27ec`, run 1, run 2). Each share makes a new link; the first two are still live and orphaned because Stop Sharing is never pressed. Only run 2's is recorded. |

Hypotheses from the coordinator:
1. A second dialog after the sheet's Share: none appeared. Every second for 30 s the probe listed all windows, sheets and popovers of Shortcuts, `ShortcutsViewService`, `ShareSheetUI` and `UserNotificationCenter`; the only surface was the one sheet, and no button named `Copy Link` ever existed (`pressedCopyLinkAt` is null).
2. The link on the pasteboard: it is there as `public.url`, `Apple URL pasteboard type`, `public.utf8-plain-text` and `NSStringPboardType`; `changeCount` went 31 to 32 at t = 1 s. So `pbpaste` text works.
3. The CLI helper after Allow: not tried, because the UI route works. The helper stays an unresolved spike.

What the first attempt did wrong or could not explain: the first real run stopped before the sheet was answered (the script did not know the sheet). An attempt at 18:39 with the sheet answered still gave no link; the cause is unknown (candidates: the library copy was left over from the first attempt with a stale sheet, or an iCloud-side hiccup). Screenshots are unavailable: `screencapture` answers "could not create image from display" for this shell (no screen-recording permission), so the evidence is AX dumps and the probe log. The probe log redacts pasteboard text that is not a link and lists no names of other shortcuts or people.

The share step takes about 55 s of the 84 s; the time is spent in the Share command after the link is already on the clipboard (waiting for the sheet and popover to close). Not tuned.

## The macOS 27 UI path (all found by role and name through the Accessibility API; the helper is `tools/share-shortcut-icloud.js`)

- Library window: `AXWindow` titled `All Shortcuts`; sidebar `AXTable` id `library.sidebar`; toolbar buttons `New Folder`, `Sidebar`, `New Shortcut`, `Share`, `Edit`; view switch is an `AXRadioGroup` with `icon view` and `list view`; the search field is an `AXTextField` in the toolbar.
- Icon view tiles have no name in the AX tree. List view is an `AXOutline` id `view.library.table`; each `AXRow` holds the shortcut name in its first `AXStaticText`. The script therefore uses list view and restores icon view at the end.
- Selecting a row: setting `AXSelected` on the row does nothing; setting `AXSelectedRows` on the outline to a subset of its own `AXRows` array works. `AXShowMenu` on a row is unsupported, so the context menu is opened with a real right-click at the row's frame centre (the pointer is put back).
- Setting the search field's AX value looked right but the app kept the old query (the list showed "No Results for the old text"). Typing works: Edit > Search focuses the field, Cmd+A, then keystrokes.
- Row context menu: Run, Edit, Rename…, Change Icon…, Add to Dock, Share, Duplicate, `Delete…`. `Delete…` opens a sheet: "Delete shortcut “<name>”?" and "This shortcut will be deleted from all of your iCloud devices."; the confirm button is `Delete`. The script checks the sheet names exactly the shortcut before pressing.
- Share: the toolbar `Share` button (enabled only while the window is key) opens an `AXPopover` (id `ShareSheet.Popover`, a child of the button) with a button `Copy iCloud Link` among the people and app targets. Pressing it raises a sheet on the library window: "Create iCloud Link" / "Anyone with access to this shared link will be able to view the contents of this …", buttons `Cancel` and `Share`. Escape closes the popover (one Escape, then wait: a second Escape with nothing open can close the library window).
- Import: `open -b com.apple.shortcuts <file>` opens a separate unnamed window with a heading equal to the shortcut name and a button `Add Shortcut`. If a shortcut of that name exists, an alert offers `Replace`, `Keep Both`, `Cancel`; on this build `Replace` produced `<name> 2` both times it was tried, so the script deletes first.
- `shortcuts list` lags a second or two behind the UI, so every check polls up to 30 s.

## Traps found

- Another process is also named "Shortcuts": `ShortcutsViewService.xpc` (bundle `com.apple.WorkflowKit.ShortcutsViewService`, it hosts the alerts of a CLI-run shortcut). `tell application "Shortcuts"` and `Application('Shortcuts')` can activate it, which disables the real app's toolbar. Activation is by bundle id `com.apple.shortcuts`, and every key or mouse event is posted only after the front app's pid equals the Shortcuts pid.
- Another session's Playwright Chrome took focus several times during the work. Every wait loop re-fronts Shortcuts; a miss is retried up to 3 times.
- In the Bash tool's shell `pbcopy` and `pbpaste` are shell functions (ShellFish integration) that print "Standard output is not tty" and hang; the script calls `/usr/bin/pbcopy` and `/usr/bin/pbpaste`.
- `shortcuts sign` rejects an input whose name does not end in `.shortcut` ("isn't in the correct format"), and cannot write its output into `/Volumes/Local Files/...` ("couldn't be saved"); sign into `/tmp` and copy.
- `tools/share-shortcut-icloud.sh` exit codes: 3 Accessibility, 4 no enabled Copy iCloud Link, 5 element not found in time, 6 selection check failed, 7 link not live, 8 no link on the clipboard, 9 library mismatch, 10 record or tests failed.

## CLI route spike (15 minutes, not resolved)

- The Shortcuts app ships the action `CreateShortcutiCloudLinkAction` ("Create iCloud Link for Shortcut", parameter `shortcut` of entity `WFWorkflowReference`, output a primitive) in `/System/Applications/Shortcuts.app/Contents/Resources/Metadata.appintents/extract.actionsdata`, with `SearchShortcutsAction` (parameter `searchPhrase`). `shortcuts` itself has run, list, view and sign only.
- `shortcuts/dev/gen_share_helper.py` writes a helper `KidsMediaShare` (Search Shortcuts for the fixed name, Create iCloud Link, Stop and Output). Guessed and not confirmed against Apple: `AppIntentDescriptor` team id `0000000000`.
- With a variable token in `searchPhrase` the run stopped on a prompt (`AXPlaceholderValue` "Text") in `ShortcutsViewService`; with a literal string it did not.
- `shortcuts run KidsMediaShare` then raised a window titled `Privacy`: "Allow “KidsMediaShare” to create iCloud link?" with buttons `Don’t Allow` and `Allow` only (no always-allow). `Allow` was pressed through the AX API three times; the run never returned output within 90 to 100 s, and no link reached `--output-path`. Not tried: Set Clipboard instead of Stop and Output as the last action.
- "The library cannot" and "the device cannot" are not separated here: it is unknown whether a link was created and lost on the output path, or never created.
- Helper copies imported during the spike were deleted again by exact name; the signed helper file is not committed (each signing differs).
