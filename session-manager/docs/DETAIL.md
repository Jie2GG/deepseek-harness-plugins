# Session Manager

> **Audience:** users. This document covers **what changes once the plugin is installed, how archiving and
> deleting work, the reasons a deletion can be refused, and what an uninstall leaves behind**. Development
> commands and implementation boundaries live in [README.md](../README.md), the AI-only code map in
> [CODEMAP.md](../CODEMAP.md), version history in [CHANGELOG.md](../CHANGELOG.md); the Chinese body is
> [DETAIL.zh.md](DETAIL.zh.md).

In one line: a **Sessions** page in Settings that turns every session into one searchable, filterable,
multi-selectable table you can archive or delete in bulk, plus a **Delete session** row in the workspace's
session menu — it stops whatever is still running first, then removes the session and its subagent sessions
from disk.

Use it when sessions pile up and you need a cleanup pass: archive what finished, delete what is worthless,
and do it through a bulk entry point that neither mis-deletes nor deletes half of something.

## What changes

| Where | After installing |
| --- | --- |
| Settings navigation | A new **Sessions** entry (ordered after Models and before Plugins) with an archive-box glyph instead of the default gear |
| Settings → **Sessions** | A session table: search box, two filter dropdowns, a select-all checkbox, and per-row Archive / Unarchive and Delete |
| The workspace's session menu | A new red **Delete session** row with a trash glyph, placed after the shipped Archive row, separated by a divider |
| Both delete paths | Both ask for confirmation; the dialogs use the shell's own modal chrome, and cancelling or closing touches nothing on disk |
| Session data itself | Only **reads** the shell's session and workspace stores — no second ledger, and nothing is changed on your behalf |

## How the Sessions page works

- **The list** shows **top-level sessions only** — a subagent session is internal to its parent, so it is not
  listed on its own and goes away when its parent is deleted. Each row carries the title, the workspace it
  belongs to (or "No workspace"), the date it last changed (hover for the time as well), and its state:
  Running, Unarchived, or Archived. Newest change first; ties broken by title.
- **Search** matches the title, case-insensitively. What you search is exactly what the row shows: the
  session's durable title, else its workspace directory name, else its id.
- **Filters**: by workspace (All workspaces / a named one / No workspace) and by archive state
  (All sessions / Unarchived / Archived). When the filtered choice stops existing, the dropdown falls back to
  "all" instead of stranding the page on an empty table.
- **Selection**: tick individual rows, or click the header checkbox to select every **visible** row (the box
  shows the indeterminate state for a partial selection). Changing the search text or either filter clears the
  selection, so you cannot bulk-delete rows you are not looking at.
- **Bulk actions**: once anything is selected, the bar above the table offers **Archive selected** and
  **Delete selected**. While a bulk archive runs, the other controls are disabled and nothing is submitted twice.

## Archiving: reversible, but running work must stop first

Archiving uses the shell's own archive set, so it is **reversible**: press Unarchive on the same row and the
session comes back. The sidebar and this page share one live list, so both update together.

When you archive a session that is still running, the Host refuses first and this plugin then opens a
**Stop and archive this session?** dialog listing the work about to be stopped (the turn in progress, running
subagents, background jobs, scheduled reminders — with counts). Only confirming retries with "stop it as well";
cancelling leaves everything as it was.

**Bulk archiving does not stop sessions for you**: running sessions are skipped and the result says
"Archived N sessions; M skipped because work was still running" — nothing is interrupted in bulk without being
named. Stop it per row if you want it archived.

## Deleting: permanent, stop-then-delete

Deletion is **irreversible**: no trash bin, no undo. It removes the on-disk directory prepared for that
session, including that session's log and **every subagent session beneath it, at every level** (the delete
walks the parent chain, not just one generation). Sessions forked from it are ordinary sessions, not children,
and are not dragged along.

Each delete runs in this order, and any wrong step aborts **before the first file is removed**:

1. resolve the session and work out its subagent tree;
2. derive each session's on-disk directory and verify it: exactly one session directory below the Host's
   session root, every component a real directory rather than a symlink or junction, and the directory name
   matching the canonical encoding of the session id;
3. stop whatever each session still runs (an active turn, subagent, background job, scheduled reminder), then
   re-check — if anything survived, the whole request stops there;
4. starting from the deepest subagent and working up, retire each session from the live state, remove its
   directory, then drop it from workspace membership and from the archive and pin sets.

A bulk delete processes the ids you selected, in selection order, **one after another** — never concurrently, so
the persistence writer is never raced. A partial failure is reported honestly: what is already gone stays gone,
what remains is listed with its reason, and you can retry just the rest.

## What a failure looks like

The Host returns a refusal *code* and the page words it in your interface language. All eight languages
(en / zh / ja / es / fr / de / ru / pt) cover every message; the English wording below is what you see with an
English interface:

| You see | What happened | What to do |
| --- | --- | --- |
| No session was named | The request carried no usable session id | Trigger the action again |
| That session no longer exists | It is already gone (another window deleted it, or it never existed) | Refresh the list |
| A subagent session cannot be deleted on its own; delete its parent conversation | Delete was aimed at a subagent session | Delete its parent |
| The session is still running (the turn in progress, running subagents…) and could not be stopped, so it was not deleted | The stop request went out, the work survived it | Wait for it to finish, or stop it yourself first |
| The session is still live and could not be released | The session was torn down but still appears in the Host's live table | Retry; restart the panel if it persists |
| This Harness does not expose the on-disk session layout needed for deletion | This instance's persistence backend cannot give a verified on-disk location | Don't delete here; use a Host configuration that supports it |
| Some sessions could not be deleted: {n} removed, {m} still present. Retry the remaining ones | A bulk delete stopped mid-way | Retry the remaining ids |
| Deleted {n} sessions; {m} could not be deleted. + the concrete reason | Individual sessions in the batch failed | Read the reason, fix it, retry |
| The session is still running and could not be archived | The Host refused without naming stoppable work | Stop the work, then archive |
| The Host half is still running an older build; restart DSH and try again. | The browser half updated, the Host half did not | Restart the panel once |

On a bulk delete, every session that did get removed is taken out of the table immediately and the Host's
session list is refreshed; when nothing at all was removed, the confirmation stays open with the reason inside
the dialog so you can retry straight away.

## Interface language and appearance

- Every string comes from this package's own eight dictionaries and follows the language picked in Settings.
  All eight carry the **complete** key set — a missing key is a compile error — so no sentence is ever half in
  one language and half in another; an interface language outside these eight falls back to English wholesale
  through the Host's locale service. That covers the delete dialogs, the Sessions page, the bulk summaries and
  every refusal above.
- Every color is a platform `--dsw-*` theme token, so the page follows your light or dark appearance and any
  third-party theme preset rather than forcing its own palette.
- The Settings navigation entry carries the package's own archive glyph, drawn in that row's label color.

## Installing and uninstalling

1. **Build**: in the plugin directory, `pnpm install && pnpm run build` (`lib/` is not committed).
2. **Install**: on DSH's **Plugins** page press **Add plugin** and give the absolute path of this directory,
   then enable the row; or run `dsh plugin --profile <name> add .` in this directory.
   **This package is not on npm yet** — installing by package name will not work.
3. **Restart the panel once**: the Host half (the delete routes) is mounted at startup. The browser half
   updates when the page reloads, so after an in-place upgrade the Host half is still the old code until you
   restart — the page then shows the restart message above.
4. **Uninstall**: remove it on the Plugins page (or `dsh plugin --profile <name> remove
   @jie2gg/dsh-plugin-session-manager`) and restart the panel once; the Settings page, the menu row and the
   delete routes all disappear.

**Uninstalling deletes no sessions.** This plugin owns no storage domain, no credentials, no cache and no
temporary directory: everything it contributes is interface plus two same-origin routes, and removing it takes
both away. What stays on disk is only what you deliberately removed while using it — those really are gone, and
reinstalling the plugin does not bring them back. Sessions you never deleted sit in the Host's session
directory as usual. Wiping an instance's session data means clearing the Host's session root, not this plugin.

## Where the data lives

- The **Host owns** the session files: under the default profile they live in `sessions/` inside the DSH home
  directory, grouped by the session's working directory — one escaped name per directory (this plugin's own
  repository appears as `--D-deepseek-harness-plugins--`), and a session with no working directory falls under
  `_no-cwd` — one directory per session. The plugin never moves, renames, or keeps its own copy of that
  bookkeeping.
- A delete removes exactly one **verified** session directory (its log and companion files) beneath the Host's
   session root, and only ever works inside that root; a directory that fails verification is refused rather
   than deleted "as the request asked".
- A request never carries a path: the page names a session id, the Host derives the location itself, and no web
  page can steer where it deletes.

## Permissions and safety boundary

- The Host opens **two same-origin POST routes**, for delete and delete-many only. Listing and archiving go
  through the Host's own services and never touch these routes.
- Cross-origin requests are refused (403); only same-origin callers are served. Session ids are length-capped
  and batch requests are count-capped, so one page cannot pin the Host.
- No new privilege and no wider write surface: the only destructive thing this plugin does is remove a session
  directory the Host itself owns — always confirmed, always stopped first, always verified first.
- These routes carry **no sign-in check of their own**, only the same-origin rule. When the instance sits behind an
  authentication plugin, an unauthenticated call is stopped by that gate first (observed on this machine on
  2026-12-03: an anonymous POST answers `401 {"error":"unauthorized"}`); the page gets through because it sends
  its own login cookie.

## Limits and known edges

- **Only top-level sessions can be deleted**, there is no trash bin and no undo. Keep it if you might want it.
- **No rename, move, export, or merge**: those belong to the Host or to other plugins. This plugin does search,
  filter, archive and delete.
- **No full-text search across workspaces**: the search box matches titles, not message content.
- Deleting depends on the Host exposing session persistence and activity; when either is missing you get one of
  the explicit refusals above instead of a half-deleted session.
- The Settings navigation icon is replaced by matching the **rendered label**, because the shell's CSS-module
  class-name hashes rotate between releases. After upgrading DSH, take a look at whether that glyph is still
  there (the entry itself is unaffected).

## Interface preview

Settings → **Sessions** (light theme, captured with a Chinese interface; the layout is identical in English):
two sessions selected, so **Archive selected** and **Delete selected** appear at the top right; each row shows
title, workspace, date, state and its inline actions, and the navigation entry carries the archive-box glyph.

![Sessions page: search box, two filter dropdowns, selection with bulk actions, and the session table](../assets/screenshot-sessions.png)

**Read this picture for what it actually is**: it arrived with the 0.0.1 port and was captured in the
**original author's (CoolTea's) own environment** — the account in the bottom-left corner, those workspace names
on the left (`dsh-cool-plugins`, `cooltea`, `cool-skills`) and the sessions dated 2026-11 are his. The DSH build
used for the capture is not recorded in this repository (**待确认** / to be confirmed), and the shell's own
navigation text has since drifted: the entry that reads "内置插件" in the picture is **Plugins** in the current
0.2.3-alpha.3 line. So:

- **Trustworthy**: the parts this plugin draws itself — the search box, the two filter dropdowns, "N selected"
  with **Archive selected** / **Delete selected** on the right, the three column headers (Session / Status /
  Actions), the per-row Archive and Delete, the date and the three state colors, and the archive-box glyph on the
  navigation entry. Each of those matches the current implementation.
- **Not evidence**: the rest of the shell's labels and entries (they change with the DSH release) and the session
  data in the picture itself.
- **To refresh it**: install the plugin into a profile, restart the panel, capture by hand (2560×1640 is the
  scale used here), archive the result under `artifacts/<version>/`, then replace
  `assets/screenshot-sessions.png` and update this section in both DETAIL documents — this package has no
  `tests/live/`, so there is no scripted screenshot to run.

## Port origin and license

Apache-2.0 (full text in the repository root `LICENSE`). This plugin is a faithful port of CoolTea's
`dsh-cool-session` (**MIT**): the delete routes and the Sessions page were migrated with their original
behavior, and every internal identifier was renamed to `session-manager` so it can coexist with the upstream.
The upstream's UI and icon libraries, which were only published inside its own workspace, are vendored into this
package — there is no `@dsh-cool/*` dependency at runtime. The buttons, modals, menus and inputs come from the
host components of DeepSeek's own DSH (**MIT**), resolved from the Host and not shipped in this package. Those
parts keep their original licenses; the repository's Apache-2.0 neither changes nor replaces them. Item by item,
see the "License and credits" section of [../README.md](../README.md).
