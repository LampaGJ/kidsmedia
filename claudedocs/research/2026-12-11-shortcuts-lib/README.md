# The Shortcuts library command: what the helper run does (2026-12-11, issue #99)

Observed on macOS 27.0.1 (build 26A434), Shortcuts 10.0, in the logged-in GUI session of the Mac Studio. The extraction (`Metadata.appintents/extract.actionsdata`) carries the generator `xcode-tools 27A200c`. One thing that would break it: a Shortcuts update that changes the text or buttons of the four Privacy alerts below (the watcher then presses nothing and the run stops at its bound with an `ERROR:` line), or a Shortcuts update that starts to import the two attribute actions (nothing breaks; `attrs` stays off until someone turns `WITH_ATTRIBUTES` on in `shortcuts/dev/gen_lib_helper.py`).

## The open spike: after Allow, the run does not hang

- After Allow the helper run returns. The guess in #99 (the Create iCloud Link sheet, Cancel and Share, waits for Share) is wrong for a helper run: no sheet appeared in any run. The watcher looks for it by role in every window of Shortcuts, `ShortcutsViewService`, `ShareSheetUI` and `UserNotificationCenter` (`trace-share.jsonl`).
- The first agent's hang has a likelier cause than the sheet. Its helper ended in Stop and Output of the link item. In a Text the link item is converted to the web page it points to, which raises two more Privacy alerts ("access 1 url, 1 text item, and 1 shortcut while loading web content on www.icloud.com") and writes the page text. Measured once with the prefix `link: `: three output files, one of them the page text of the share page, with the shortcut's name in it. Not tested: the first agent's exact helper, so this is a likelier cause, not a proven one.
- Allow once answered the create-link alert in every run. The first agent saw only Allow and Don't Allow on this alert; here the buttons are Show, Don’t Allow, Allow Once and Always Allow.
- The fix that works: the helper sends the link to the clipboard as the URL item itself (Copy to Clipboard); one more alert ("copy 1 url, 1 text item, and 1 shortcut to the clipboard") is answered with Allow Once. The URL sits on the clipboard as `public.url` with no plain-text flavour, so `pbpaste` prints nothing; the command reads the `public.url` flavour and puts the old clipboard text back. `share` takes 16 to 19 s.
- So `share` runs headless with the watcher. The window route stays in `tools/share-shortcut-icloud.sh --ui`.

## The alerts a helper run raises (every one answered by `tools/share-shortcut-icloud.js watch`, by role and exact title)

| Alert text | Raised by | Buttons | Pressed |
|---|---|---|---|
| Allow “KidsMediaLib” to share 1 text item with “Shortcuts”? | create, folder, rename, move (a text passed to a Shortcuts action) | Show, Don’t Allow, Allow Once, Always Allow | Allow Once |
| Allow “KidsMediaLib” to create iCloud link? | share | Show, Don’t Allow, Allow Once, Always Allow | Allow Once |
| Allow “KidsMediaLib” to copy 1 url, 1 text item, and 1 shortcut to the clipboard? | share | Show, Don’t Allow, Allow Once, Always Allow | Allow Once |
| Allow “KidsMediaLib” to delete 1 shortcut? | delete | Show, Cancel, Delete, Delete Always | Delete, only while a delete runs |

Always Allow and Delete Always were never pressed. The alerts appear on every run (about 12 s in, after the helper has walked the library), so the watcher runs during every op. An alert that is not on this list is left alone and the run stops at its bound (default 100 s, at most 115 s; the watcher itself ends after at most 120 s). At the end the watcher presses Don’t Allow or Cancel on any alert of the helper still open, so a cut-off run leaves none behind.

Two things were learned the slow way and are in the code. A run whose input file does not end in `.txt` reads the file as a file, not as text, and fails with "The index you specified was outside of the possible range". And `Create Shortcut` opens an editor window unless `OpenWhenRun` is false; with the editor open the Accessibility scan of the Shortcuts app takes up to a minute per pass and two helper runs hit their bound. The helper sets `OpenWhenRun` to false on create, folder, rename and move.

## Live test (`tools/shortcuts-lib.live-test.sh`, log in `live-test.txt`, re-run in full after the last change to the helper)

Throwaway names only: `KidsMediaLibProbe`, `KidsMediaLibProbe2`, `KidsMediaLibProbeFolder`. 10 checks passed, 0 failed (the folder step made nothing in the final pass):

| Step | Result |
|---|---|
| create `KidsMediaLibProbe` | `created: KidsMediaLibProbe`, 3 s, `shortcuts list` shows it once |
| rename to `KidsMediaLibProbe2` | 17 s, new name once, old name gone |
| folder `KidsMediaLibProbeFolder` | made in an earlier pass (3 s); the final pass found it and did not make it again |
| move into the folder | 17 s, `shortcuts list --folder-name KidsMediaLibProbeFolder` shows it |
| share | 18 s, `https://www.icloud.com/shortcuts/2b367f74523042c7b4ccb58fcd6077b0`, matches `^https://www\.icloud\.com/shortcuts/[0-9a-f]{32}$` |
| record API before the delete | HTTP 200, `fields.name.value` = `KidsMediaLibProbe2`, `deleted` false |
| delete by exact name | 17 s, gone from `shortcuts list` |
| record API after the delete | HTTP 200, name `KidsMediaLibProbe2`, `deleted` false (the link outlives the library copy, as it did for KidsMediaSetup) |
| negative, the command, name that does not exist | `ERROR: expected exactly 1 shortcut named 'KidsMediaLibNoSuchName' in 'shortcuts list', found 0; nothing was changed`, exit 1 |
| negative, the helper itself (the command's guard bypassed) | `ERROR: expected exactly 1 shortcut named KidsMediaLibNoSuchName, found 0; nothing was changed`; the library kept 422 shortcuts |
| end state | no name starting `KidsMediaLib` except `KidsMediaLib` itself |

`tools/shortcuts-lib.sh doctor` passed (Accessibility, the helper present once, a delete of a missing name stopped with `ERROR:`).

Not tested live: a name that exists twice. The command cannot create a duplicate (it refuses), and no helper op or the UI routine can delete one of two shortcuts with the same name (both stop on a count other than 1), so a live duplicate would be left behind. The helper's count test is checked offline (`shortcuts/dev/test_lib_helper.py`, 80 checks) and live for a count of 0.

## `attrs get` and `attrs set`: blocked

Shortcuts refuses to import a helper that holds `GetShortcutAttributesAction` or `SetShortcutAttributesAction`: the Add Shortcut click shows "Can’t Import Shortcut: This shortcut can’t be imported because it contains features not supported on this device." The cause is in the action, not in a value: refused with each of the seven attribute literals (checked with `showInShareSheet`), with the `attribute` key removed, with `OpenWhenRun` false, for Get alone and for Set alone. The other six actions import. The library and ToolKit data list both actions for macOS 27. Not tried: a dictionary form of the enum value (no example of one was found), and the Shortcuts window as the route to the settings. So `tools/shortcuts-lib.sh attrs …` exits 1 with a plain message, and the helper has the branches switched off (`WITH_ATTRIBUTES = False`).

## Links made and state changes

- Each `share` makes a new link. Ten runs raised and answered the create-link alert (four of the ten returned nothing because the output was a URL item in a Stop and Output; the link may or may not have been made). Four links are known and still live: `28a4a8eb2a4041f98ffa496172247bc6`, `0be5a294f92c4ea49c5524f266f9d28b`, `52f12f87e7904464a9714bc87ed8d94d`, `2b367f74523042c7b4ccb58fcd6077b0`. Each points to an empty shortcut named `KidsMediaLibProbe2`. Stop Sharing was never pressed.
- Left behind: the shortcut `KidsMediaLib` (the helper, installed on purpose) and the empty folder `KidsMediaLibProbeFolder` (no action deletes a folder).
- The clipboard text was saved and put back after every `share` run (length checked, content never printed).
