# Shortcuts.app's own actions that the `shortcuts` command does not expose

Owner, 2026-12-11, verbatim: "what other actions hide inside shortcuts.app that are not exposed in shortcuts cli" and "there must be cli for shortcuts sharing we could use". This folder keeps the answer. Issue: #98.

## What was measured (this Mac: macOS 27.0.1, Shortcuts 10.0)

- The `shortcuts` command has four subcommands: `run`, `list`, `view`, `sign` (`shortcuts --help`). `shortcuts sign` has two modes (`anyone`, `people-who-know-me`) and makes no link. The scripting dictionaries (`sdef`) of Shortcuts.app and Shortcuts Events.app have no share, link or iCloud term.
- The app's own App Intents metadata, `/System/Applications/Shortcuts.app/Contents/Resources/Metadata.appintents/extract.actionsdata`, declares **15 actions**, 2 entities (`WFWorkflowReference`, `RootNavigationDestination`), 3 queries (`WorkflowQuery`, `FolderQuery`, `DestinationQuery`) and 2 enums. `extract-actions.py` writes them to `actions.json`, `entities.json` and `attributes.json` (the input's SHA-256 is recorded in each file; rerun it after an OS update and diff).
- Their workflow action identifiers are `com.apple.shortcuts.<id>`. They are Shortcuts actions, so a helper shortcut can run them and `shortcuts run <helper>` is the nearest thing to a command line for them. None needs a new subcommand.

| Group | Actions (`openAppWhenRun` false unless marked) |
|---|---|
| Share | `CreateShortcutiCloudLinkAction` (param `shortcut`) |
| Library | `DeleteWorkflowAction` (`entities`, an array), `RenameShortcutAction`, `CreateWorkflowAction` (an empty shortcut), `CreateFolderAction`, `MoveShortcutToFolderAction` |
| Settings | `GetShortcutAttributesAction`, `SetShortcutAttributesAction` (operation `turn` or `toggle`, plus a state) |
| Needs the app in front | `SearchShortcutsAction`, `OpenWorkflowAction`, `OpenNavigationDestinationAction`, `ChangeShortcutIconAction`, `AddShortcutToHomeScreenAction`, `GenerateShortcutAction` (Apple Intelligence) |
| Other | `StopWorkflowAction` |

The seven settings of `ShortcutAttribute`: `receivesInputFromSearch`, `showInShareSheet`, `showOnWatch`, `pinInMenuBar`, `onScreenContent` ("Receive What's On Screen"), `quickActions`, `allowWhenLocked`.

**There is no import action.** Putting a `.shortcut` file into the library still takes the Add Shortcut click.

## What the agent measured with them (evidence in `../2026-12-11-icloud-share/`)

- `shortcuts/dev/gen_share_helper.py` builds a helper shortcut around `CreateShortcutiCloudLinkAction`. `shortcuts run` starts it. Apple then raises a Privacy alert, "Allow ... to create iCloud link?", with only Allow and Don't Allow (no always-allow). After Allow the run did not return in 90 to 100 s. The likely cause (the same "Create iCloud Link" sheet, Cancel and Share, that the window route answers) was not tested because the window route worked first. Reported by the agent; not re-measured.
- The window route (`tools/share-shortcut-icloud.sh`) works: two runs in a row, link live before and after deleting the library copy.

## Prior art (GitHub, star counts read 2026-12-11)

| Repo | Stars | What it does with these actions |
|---|---|---|
| electrikmilk/cherri | 1,733 | A language that compiles to Shortcuts; `actions/shortcuts.cherri` wraps 4 of the 15 (create link as `createShortcutLink`, create shortcut, search, open). |
| viticci/shortcuts-playground-plugin | 1,245 | Lists all the identifiers in `APPINTENTS.md` (installed here under `~/.claude/plugins/marketplaces/shortcuts-playground/`). |
| Jozwiaczek/iphone-alarms-sync (GPL-3.0) | 37 | `scripts/bridge.py` generates a helper with ops export, link (create link, then Set Clipboard) and delete. The closest match to our need: learn its plist shape, do not copy its code. |
| joshfarrant/shortcuts-js | 1,753 | Builds shortcut files only; last push 2023. |
| sindresorhus/Actions | 3,080 | Adds actions to Shortcuts; no library management found. |
| blacktop/ipsw-diffs | n/a | Diffs of Apple frameworks that show these intents; evidence, not a tool. |

No packaged library manager for Shortcuts.app turned up in a handful of GitHub repo and code searches (not exhaustive).

## Use

Built (issue #99): `tools/shortcuts-lib.sh` runs one helper shortcut, `KidsMediaLib` (`shortcuts/dev/gen_lib_helper.py`), that wraps six of the 15 actions: `CreateWorkflowAction`, `CreateFolderAction`, `CreateShortcutiCloudLinkAction`, `DeleteWorkflowAction`, `RenameShortcutAction`, `MoveShortcutToFolderAction`. All six work headless from `shortcuts run` on macOS 27.0.1 when a watcher answers the Privacy alerts they raise. `GetShortcutAttributesAction` and `SetShortcutAttributesAction` are not usable: Shortcuts refuses to import a shortcut that holds either ("contains features not supported on this device"), with every attribute value, without the attribute parameter, and with `OpenWhenRun` set. The spike's open question is answered: after Allow the run does return; no Create iCloud Link sheet appears in a helper run, and the link has to be read from the clipboard because a link put in a Text makes Shortcuts load the web page. Details: `claudedocs/research/2026-12-11-shortcuts-lib/README.md` and the section "The Shortcuts library command" of `shortcuts/README.md`. `tools/share-shortcut-icloud.sh` now deletes and shares through the command; its old Share-menu route is behind `--ui`. Not built: `SearchShortcutsAction`, `OpenWorkflowAction`, `OpenNavigationDestinationAction`, `ChangeShortcutIconAction`, `AddShortcutToHomeScreenAction`, `GenerateShortcutAction`, `StopWorkflowAction` (they need the app in front or are not library management).
