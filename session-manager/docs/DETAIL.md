# Session Manager

Session Manager gives you one place to see every session and clean them up. It
adds a **Sessions** page to Settings for searching, filtering, archiving and
deleting sessions in bulk, and a **Delete session** action to the session menu.

## What you get

### A Sessions page in Settings

Open Settings and the **Sessions** entry lists every top-level session the
Harness knows about, newest first. Each row shows the session's title, its
workspace and when it last changed, and whether it is running, archived, or
plain. From there you can:

- **Search** by title — the box matches exactly the text you can read in the row.
- **Filter by workspace** (All workspaces / a named one / No workspace).
- **Filter by archive state** (All / Unarchived / Archived).
- **Select** individual rows or all visible rows, then **Archive selected** or
  **Delete selected** in one action.
- **Archive** or **Unarchive** a single row; the sidebar and the page share the
  same live list, so both update together.

The page reads the shell's own session and workspace stores rather than keeping a
second copy, so it never drifts from what the sidebar shows.

### Delete in the session menu

The session's action menu grows a **Delete session** row (in the destructive
group, beside the shipped Archive row). Choosing it opens a confirmation before
anything is removed.

### Deleting is permanent, and safe

Deletion removes the session's files from disk, including the log and every
subagent session beneath it. Because that cannot be undone, the plugin always
confirms first. Before it deletes, it **stops whatever the session is still
running** — an active turn, a subagent, a background job or a scheduled
reminder — and only removes the files once that work has actually stopped. If the
session is still busy after the stop request, nothing is deleted and you are told
why.

When you try to **archive** a session that is still running, a dialog lists the
work that will be stopped and asks you to confirm "stop and archive" first.

A partial failure is reported honestly: it tells you how many sessions were
removed and which ones remain, so you can retry just the rest.

## Languages

The Sessions page and both confirmations are fully localized. English, 简体中文,
日本語, Español, Français, Deutsch, Русский and Português ship together, and the
text follows the language you pick in Settings — including the wording of
refusal messages, which the page composes from the reason the Host gives back.

## Appearance

Every color comes from the platform's own theme tokens, so the page follows your
light or dark appearance (and any theme you use) instead of forcing its own look.
The Sessions entry in the Settings navigation carries an archive glyph in place of
the default gear.

## Installing

Add this bundle by its package name, `@jie2gg/dsh-plugin-session-manager`, and
enable it in the plugin panel. The Settings page and menu row appear once the
browser half loads with the session shell.

The delete command runs on the Host behind a same-origin route; the browser half
has no direct way to delete a session, so it asks the Host, which never trusts a
path from the request — it derives and verifies the on-disk location itself.

## Notes

- This is a faithful port of the `dsh-cool-session` plugin by CoolTea, rebuilt as
  a standalone package: its shared UI and icon libraries are vendored into the
  plugin, so the bundle carries no workspace dependency, and it is compiled
  against the running DeepSeek Harness UI primitives.
- Deleting only removes top-level sessions and the subagent sessions under them.
  A subagent session is not listed on its own; deleting its parent conversation
  takes the subagents with it.

## License

Apache-2.0.
