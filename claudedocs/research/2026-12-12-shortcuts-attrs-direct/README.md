# Shortcut attributes through WorkflowKit in our own process

Owner, 2026-12-12, verbatim: "take another swag at getting attrs to work." Open item of #99
(`attrs get` and `attrs set` were blocked) and part of #101 (library operations in our own process).

## Question

Shortcuts refuses to import any helper Shortcut that holds the Get or Set Shortcut Attributes
actions ("contains features not supported on this device"; #99 tried every value, with and
without the attribute key and with `OpenWhenRun` off). Can a command line read and change the
seven attributes another way?

## Answer

Yes for six of the seven. We open the library with `WFDatabase` from an ad-hoc-signed process
that we compile ourselves, so no helper and no window is involved. The mapping and the
read-back were measured on scratch copies. The live write was measured once, for the Menu Bar
attribute, on a throwaway shortcut (observation 8).

- `tools/shortcuts-attrs.m` is the tool; `tools/shortcuts-attrs.sh` builds it and enforces the
  safety rules; `tools/shortcuts-attrs.test.sh` is the offline test.
- `get` reads a read-only sqlite backup of the library. `set` is a dry run on a scratch copy
  unless `--live` is given, and `--live` only accepts shortcut names that start with `KidsMedia`.

## Observations (all on scratch copies; commands in this folder)

1. `+[WFDatabase defaultDatabase]` returns nil in our process, but
   `-initWithPersistenceMode:fileURL:error:` (mode 0) opens a `sqlite3 .backup` copy and reads
   all visible shortcuts (423 at the time; `shortcuts list` agreed in the #100 pass).
2. The seven attribute ids are the app's own `ShortcutAttribute` cases
   (`../2026-12-11-shortcuts-app-actions/attributes.json`). `attr-diff.sh` applies one change per
   fresh copy and diffs the stored `ZSHORTCUT` row (`results-attr-diff.txt`):

   | Attribute id | WorkflowKit change | What the library stores |
   |---|---|---|
   | showInShareSheet | type `ActionExtension` | collection `ShareSheet` |
   | quickActions | type `QuickActions` | collection `QuickActions` |
   | pinInMenuBar | type `MenuBar` | collection `MenuBar` |
   | showOnWatch | type `Watch` | collection `Watch` |
   | onScreenContent | type `ReceivesOnScreenContent` | column `ZRECEIVESONSCREENCONTENT` = 1 |
   | allowWhenLocked | `setDisabledOnLockScreen:` (inverted) | column `ZDISABLEDONLOCKSCREEN` |
   | receivesInputFromSearch | none found | column `ZRECEIVESINPUTFROMSEARCH` (0 for all 423 shortcuts) |

3. `receivesInputFromSearch` is read from the shortcut reference, and no setter exists among the
   106 instance methods of `WFWorkflowRecord`. Two type strings I guessed
   (`ReceivesInputFromSearch`, `WFWorkflowTypeReceivesInputFromSearch`) saved without error and
   changed nothing that matters, so the tool reads it and refuses to set it (exit 5).
4. Every real change also rewrote `ZSYNCHASH`, `ZMODIFICATIONDATE` and `ZSPOTLIGHTSYNCHASH`, and
   the `ZSYNCHASH` values were identical across two separate runs, so they come from the content.
5. `tools/shortcuts-attrs.test.sh`: 30 checks pass. Each of the six settable attributes flips
   when set, a separate process reads it back, no other attribute changes, and setting it back
   restores the baseline. It also checks the refusals (exit 5, exit 65, exit 3) and that the dry
   run changes nothing.
6. A scan of all 423 shortcut records found uses of the iCloud-link, delete and rename actions
   only in our own helper shortcuts, and no use of the attribute actions. There is no Apple-made
   example of their encoding to copy.
8. Live write (`results-live-probe.txt`, `live-probe.sh`): on a throwaway `KidsMediaLibProbe`
   (created and deleted by the #99 helper), `attrs set ... pinInMenuBar on` through the live route
   moved the running Shortcuts app's own sidebar count `Menu Bar` from 10 to 11, and `off` moved it
   back to 10. The deletion moved `All Shortcuts` back from 423 to 422. The counts were read from the
   app through Accessibility, without a click, and the change showed by the first read after the
   write (0 s and 1 s; a read comes a few seconds after the write, so the true delay is below that).
   Two cycles, same result. The library ended with only `KidsMediaLib` among the `KidsMedia*` names.
9. The first live cycle had `setPostDistributedNotifications:YES` on, the second had it off. Both
   showed in the app within a second, so the switch is not needed and was removed from the tool.
   An observer for distributed notifications saw no shortcut- or workflow-named one in either
   cycle, so how the app notices the write is not known (store change tracking or file events are
   candidates).
7. Other types in the record vocabulary: `NCWidget` maps to `ZHIDDENFROMWIDGET`, `Sleep` to a
   collection. They are not among the seven.

## Inferences

- A save marks the record as changed for sync (observation 4, plus `lastSyncedHash` and
  `syncHash` on `WFWorkflowRecord`). Medium confidence: nothing here observed an upload.
- The live save is safe for a throwaway: two create, set, set back, delete cycles left no residue
  in the library or in the app's counts. That is two cycles on one attribute, not a proof for all
  seven.

## Unknowns

1. Whether a live attribute change syncs to the owner's iPad (only the owner can see that). The app
   saw the Mac side at once. Nothing here observed an upload.
2. Whether the five attributes other than Menu Bar behave the same live. They use the same save
   call and were read back on copies. The app's sidebar shows counts for Share Sheet and Quick
   Actions too, so those two are cheap to check the same way; `onScreenContent` and
   `allowWhenLocked` have no sidebar row.
3. The setter for `receivesInputFromSearch`.
4. Why the helper import refuses the attribute actions. This route does not need the answer.

## Caveats

- Private framework, loaded by path with `dlopen`; an OS update can rename the classes. The tool
  then fails with exit 2 and a message.
- The real library is opened only read-only for a backup, and only `--live` on a `KidsMedia*`
  name writes it. `tools/shortcuts-lib.sh attrs set` always writes live, so it is limited the same way.
