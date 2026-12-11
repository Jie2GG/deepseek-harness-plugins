# Session Expand

**Audience**: people using the DeepSeek Harness web interface.

This plugin adds one small thing to a conversation: **you can edit a message you already sent**.

## How to use it

1. Open a conversation in the web UI and find a message you sent.
2. Hover over the message (earlier ones reveal their action row only on hover) and press the
   **pencil icon** in the action row — that is Edit. DSH's own copy control and timestamp sit
   beside it, so the row looks the way it does without this plugin.
3. That prompt is placed into **DSH's own send box at the bottom of the page**. Its first token is a
   small **edit marker** — `/edit#12` in an English interface, `/编辑#12` in a Chinese one, and both
   spellings are accepted; the number is this prompt's record position in the session. After the marker
   comes the prompt's text. The pencil icon on that message lights up so you know
   which one is being edited. Everything the send box can already do is available: rewrite the text,
   attach images and files, type `/` for commands, type `@` for file references, input methods,
   paste, undo.
4. Press **Enter** or the **Send** button in the send box to apply the edit. To back out, press the
   **red ✕ button** that appears to the left of Send. It sits right after the model picker, and it is
   really DSH's own plus button in another guise: the same 32px grey circle, the same official glyph,
   simply turned 45° (a plus becomes a cross) and drawn in red, with the same spacing as everything
   else in that row. It removes this edit from the send box and puts back whatever you had typed
   there before.
5. If the send box already held text when you pressed Edit, there is **no confirmation step**: the
   prompt takes its place right away. What you had typed is kept as a backup first, so pressing the
   red ✕ puts it back — attachments and your own `@` references included. Only sending the edit
   actually replaces your text.

What happens once you send it:

- The new text **takes the place of** the original message instead of being sent as another one.
- Everything that came after the original message (the answer, later questions and answers)
  **leaves the live conversation**: the model no longer sees it and is no longer influenced by it.
- The model **answers again** from the new text.

For example: given `you A → model A → you B → model B → you C → model C`, editing B into B' leaves
`you A → model A → you B' → a fresh answer`. The old `model B`, `you C` and `model C` no longer take part.

## About the edit marker in the send box

- It is one of DSH's own **command markers** — the same mechanism as `/goal` — and it is a single
  block: one Backspace removes the whole marker.
- **Deleting the marker means leaving the edit.** The text stays in the send box for you to handle,
  the red ✕ disappears, and pressing Enter then sends an ordinary new message instead of replacing
  the prompt. To re-attach the marker, type `/` in the send box and pick
  “Edit this prompt #12” from DSH's candidate list.
- The number inside the marker is the record position of the prompt being edited, so both DSH and you
  can tell which message this edit belongs to. After a page reload the marker and the edit state come
  back (at that point the ✕ can only clear the send box — the draft from before the reload is gone).
  The marker is one block, so the number inside it cannot be retyped: either delete the whole block or
  attach a fresh one. If no marker was attached and you **typed** a leading `/edit#<position> …`
  (or `/编辑#<position> …` — both spellings are recognized) whose position does not exist, sending is
  refused with a clear reason instead of silently turning into a
  new message.

## `@` file references in the text

- If you type `@` in the send box and pick a file (or **drag** a file from the workspace or desktop into
  it), DSH puts a **file-name chip** into the text. It is really a `@path` piece of text, not an entry
  in the attachment tray.
- When you press Edit, that reference still shows as a file-name chip instead of one long
  `@absolute\path` string — that string looks like a hyperlink and cannot even be clicked. The plugin
  re-attaches DSH's own reference marker, so editing looks exactly like your first send did.
- The chip only comes back when DSH confirms the path still exists. If the file was deleted, or the `@`
  never named a path at all (mentioning another conversation's title), DSH keeps its plain text form.
- Chip or no chip, **your text is untouched**: the message is sent with the very same `@path`, and the
  model reads the same thing.
- Cancelling with the red ✕, or disabling and removing the plugin, gives you back the chips that were in
  **your own** draft at their original positions.
- To change a reference, delete the whole chip and pick another one with `@`: a chip is one block, and
  the text inside it cannot be retyped.

## Attachments

- After you press Edit, **every attachment this prompt carries shows up in DSH's own attachment tray
  inside the send box** — same place and same DSH cards as the first send: DSH's thumbnail for an
  image, DSH's "name + size" card for a file (in DSH only images can be previewed), and DSH's own
  upload progress and remove button for both. Remove it there and this edit leaves it out.
- What goes into the send box is the very same content (DSH stores attachments by content digest), so
  editing once does not create a second copy of a picture or of a file.
- Moving a stored **file** back into the send box means bringing its bytes to the browser first. DSH
  only exposes that read path for images, so this plugin registers one read-only route on the host
  side, `GET /session-expand/attachment`: it streams the bytes out through DSH's own attachment
  service, and the browser then hands them to DSH's own file picker. The route is open only to
  **your own authenticated connection**, only answers GET, and names an attachment by its content
  digest — the plugin never uses it for anything else and never looks into DSH's storage directory.
- **Only what genuinely cannot move into the send box is listed in the row just above it**: an
  attachment whose bytes could not be read, or one DSH would not accept at that moment. Normally that
  row **does not appear at all**. When it does, it shows name and size only, each with a "leave this
  out" switch; touch nothing and it is kept.
- **No fallback artwork**: for something that could not move in, the plugin does not draw its own card
  instead — the attachment is kept exactly as it was and DSH's own notice line says so.
- Pressing Edit again means taking over again: what went into the send box last time is withdrawn
  first so the tray holds a single copy of each, and the switches start from "include" again.
- Images and files you **add** in the send box still become attachments of the edited message
  (DSH stores them), counted separately from that list.
- If you toggle nothing, the attachments the original message had are **all kept** (by durable
  reference, never re-uploaded) — and typing `/edit {…}` by hand (the older `/edit-message {…}` spelling
  still works too) without a keep list works the same way.
- Dropping an attachment only stops **this new record** from referencing it: the earlier version in the
  log still shows the image, and the replacement record does not grow a second copy of it. DSH does not
  reclaim unreferenced objects today, but a future retention policy could clean them up, so do not count
  on a dropped attachment staying recoverable forever.
- Images and files that were **already staged in the send box** when you pressed Edit are not cleared;
  they ride along with this edit, because DSH only replaces the text and leaves the attachment rail
  alone. Remove them first if you do not want them.
- Cancelling with the red ✕ puts the send box back the way it was before the edit: what we moved into
  the tray is withdrawn, whatever you had staged there yourself stays, and the row above collapses
  with the edit.

## Deleting a session you no longer want

Hover the session in the sidebar and press its **“…”** button: the last row is **Delete session** —
a trash glyph, red, sitting after DSH's own Archive row. That menu, the row, the glyph and the red are
all DSH's; the plugin only registers one row with the host's menu service and draws nothing itself.

Pressing it asks first, in plain words: the title is **“Delete this session?”** and the body says
**“This permanently deletes the session and its subagent chats. It cannot be undone.”** — just those
two lines, nothing else (the session it removes is the row you clicked). Focus starts on **Cancel**,
so deleting takes a deliberate second press; Escape or clicking outside also just cancels, and
cancelling never touches the disk.

The delete is **real**: this session's log is taken off the machine, together with the **subagent chats** it spawned itself
(the rows the host marks as `subagent`), and its leftovers are cleaned out of the workspace's session list plus the
archive and pin sets. Afterwards the row is simply gone from the list.

Sessions **forked** from it are different: a fork is its own session, and side chats count as forks
too. Deleting the session you forked from leaves the fork exactly where it is — still in the list,
still on disk, still openable.

**A session you are using can be deleted too**, including the one this window has open and anything
opened since this DSH started. DSH does not expose a public verb for retiring a live session, so the
plugin borrows exactly one capability from the host's own session-store entry (nothing else is touched),
and every session that needed the borrow is listed separately in the result (`retired`) instead of being
passed off as something the host provides. The delete only runs once the session is actually off the
stage; if it cannot be retired (a future DSH changing internals, say), the whole request is refused,
the reason is shown in the dialog, and nothing on disk is touched — never a half-deleted session where
the log is gone but the row is still in the list.

When you delete **the session this window is looking at**, the interface does not stay stuck on
"session removed": the plugin presses DSH’s own **New session** for you, so you land on a fresh blank
session with a working composer, without clicking anything twice. The decision rests on two facts only:
which session was on screen at the moment the menu row was pressed, and the list of ids the host actually
deleted (swept subagents are in it, so that case jumps too). **Deleting any other session leaves the view
exactly where it is** — the conversation you are reading and the half-written draft are not touched.
And when the plugin cannot tell what is on screen, it does not jump at all.

For that refusal case the dialog also offers **“Archive, then delete”**: archiving is DSH's own action
(it takes the row out of the list) and the plugin then tries the delete once more. The honest part,
measured on a real instance: archiving alone does *not* retire the session, so that step usually ends
as *archived, log still on disk*. The notice then says exactly that — archived, still on the machine,
delete it once more after restarting DSH — and never claims the session was deleted.

The same “change nothing” rule applies when the session is a **subagent** session someone else spawned
(delete the session that spawned it and this one goes too), when this DSH stores sessions in a way the
plugin cannot
  safely delete (many sessions sharing one file), when the session's on-disk location does not line up with
  its identity, or when it still has work that will not stop (a reply being generated, or jobs, subagents
  and reminders that have not settled). Nothing on the disk is touched in any of those cases.

Deleting **does not** reach for two things: other sessions (one row at a time, plus the subagent sessions
that session spawned itself), and the attachment objects themselves — the same image can be referenced by
  other sessions, and DSH gives no verb for reclaiming them. Deleted sessions do not go to a trash bin:
  their logs really leave the machine.

## Managing sessions from Settings

Open DSH's Settings (the button at the bottom of the sidebar, or Ctrl+Alt+,) and the navigation
gains a **Sessions** page. It is laid out like a session ledger: a heading with
“Search, filter, archive or delete sessions.” under it, one toolbar row, and below that a single
bordered table card — **only the table scrolls**, while the heading, the toolbar and the
“N selected” row stay put.

- **Toolbar**: a search box (filter by name, live as you type) plus **two dropdowns**. The left one
  picks a **workspace** — “All workspaces” by default, then every workspace actually present in the
  list, ordered by name, with “No workspace” appearing only when some session really has none.
  The right one picks the **state**: All sessions / Active / Archived. Both are DSH's own dropdown
  menus, not a hand-rolled overlay.
- **Header row**: the leftmost cell is **Select all** (it draws as indeterminate when only part of
  the screen is ticked), then three columns: Session / State / Actions.
- **Two lines per session**: the name you already see in the interface (a session that was never
  titled falls back to its id), and underneath it **workspace name · update date**, e.g.
  `default-workspace · 2026-12-09`.
- **The state cell says one word**: **Running** (green), **Active** (amber) or **Archived** (grey),
  all coloured with DSH's own theme state tokens.
- **Only two text actions per row**: **Archive / Unarchive** and **Delete** (Delete takes the theme
  error colour on hover). Deleting here is the same action as “Delete session” in the session menu:
  one and the same confirmation dialog, the same refusal wording, the same "archive, then delete"
  way out.
- **Archiving a running session asks you first**: pressing Archive never stops your work behind your
  back — the Host answers “this session still has work”, and the dialog lists exactly what would be
  stopped (a turn in progress, how many running subagents, how many background jobs, how many
  scheduled follow-ups; anything DSH reports under a name this page does not special-case is still
  listed with its count, never swallowed). **Stop and archive** does the stop and the archive;
  **Cancel** changes nothing and the session keeps running. Bulk archive is even more conservative:
  it **stops nothing**, skips the running ones and reports “Archived N; M running sessions were
  skipped.”
- **Bulk actions**: only after you tick something does “N selected” gain two text buttons on its
  right — **Archive selected** and **Delete selected** (with nothing ticked they are not drawn at all,
  so an empty run cannot be started). Delete asks first in a dialog naming the count, then it deletes
  **one session at a time**: the first one that will not go stops the run, and a dismissible problem
  row states how many went, which one stopped it and why. Rows that were deleted leave the list
  **immediately**, without waiting for the Host to refresh.

This page reads the same book as the sidebar: delete or archive a session in another window and this
list follows at once. When the session list cannot be read at all, that cell says so and offers a
**Retry** instead of pretending to still load; an empty catalogue says “No sessions yet”, and a
filter that matches nothing says “No sessions match”.

**Subagent sessions are not listed**: deleting the session that spawned one removes them together.
A session **forked** from another is its own row and is never deleted along with its source.
**A blank session you never sent anything in is not listed either**: that is the draft slot DSH keeps
for a new session, it has no title to show (the row would read as a bare workspace name), so the ledger
skips it — send the first message there and it appears on its own, no refresh needed. To delete such an
untouched blank session, use the “…” menu on its sidebar row instead.
Changing a filter or the search clears the selection, so you never delete something you can no longer see.

With nothing ticked, “Delete selected” is disabled, so you cannot start an empty run; this page only
manages sessions themselves — it never rewrites the content of a session.

## Manual compaction survives closing the browser

`/compact` turns older conversation history into one summary. **With this plugin installed you can close
the browser right after pressing it**: the command waits **at most half a second** and then settles — for
a run that needs the model that line reads **「正在压缩上下文」** (compacting context) — the **one and only**
sentence the plugin writes itself. Without it the card would fall back to DSH's own “Completed”, which
talks about the command settling, not about the history being compacted. When the server finishes the run
the card switches by itself to DSH's own localized
“Compacted N history items (~M tokens)”. Closing the tab, reloading the page, or opening this session from
another device will not interrupt it. Answers DSH already settles within that half second are handed back
in DSH's own words (for example `No compactable history yet.` when there is nothing worth compacting),
so you are never left with only a status line.

Why it used to need care: this DSH binds the command to **the browser request that started it** and does
not answer until the whole compaction (including one model call that writes the summary) is done. So
closing the page cancelled the run: no history was compacted, the tokens spent on that summary call were
wasted, and the conversation kept a record that said it failed. Sending a message never behaved like that
(a prompt is only *admitted*, so generation is immune to disconnects) — manual compaction was the one
thing left hanging on the connection.

- **For a run that takes the model, how much it saved is still DSH’s own story**: the compaction and its
  result live in the session log,
  and the compaction card in the conversation shows them the way DSH itself draws it. The plugin neither
  invents another card nor reimplements compaction — which history is replaced, how the summary is
  written and stored is all still the host’s own code.
- **To stop this run**: press stop (DSH cancels the background task) or leave the session. What changes is
  that **closing the browser is no longer a way to cancel it** — that is exactly the behaviour this fixes.
- **Pressing it again while a run is going** is refused on the spot with DSH’s own busy sentence copied
  character for character (`Compaction is unavailable because this process has an active compaction, or
  the agent is not idle.`). DSH already merges “a compaction is already running” and “this turn is still
  open” into that one sentence, so the plugin uses exactly that one and puts which guard fired into the
  DSH log. You never queue two runs, and a turn that is generating is never compacted mid-flight.
- **The three refusals are DSH’s own words; the plugin writes exactly one status line**: a bad argument →
  DSH’s `Usage: /compact (no arguments)`; a compaction that cannot start right now → DSH’s busy sentence;
  a host handler that throws → the thrown reason, verbatim. When DSH settles inside that half second its
  `CommandResult` is handed over untouched (including the summary event it points the card at). The only
  sentence the plugin authors is 「正在压缩上下文」, used at the moment the run goes to the background and
  the command settles — without it that line would show DSH’s fallback word “Completed”, which reads as if
  the history were already compacted. Why not write more? DSH has no server-side notion of the interface
  language, a command hands back one plain string that goes into the session log, and the interface never
  translates that stored text — every extra sentence means picking a language for it, so the plugin writes
  the single necessary one. The command’s catalogue description, the localized entry (label, icon) in the
  completion menu and
  the Chinese alias `/压缩` stay exactly as they were without the plugin — that entry is drawn in your
  interface language by DSH itself, keyed by the host’s own command identity, which this layer copies.
- This is **a patch for the current DSH release**: without this plugin a disconnect still kills the run.
  Once DSH offers “keep running when the client leaves”, the plugin drops this layer and `/compact`
  goes back to the host’s own implementation.

## What you will see

- An edited message grows a **version stepper** to the left of its timestamp: `< 2/2 >`
  (current version / total versions). It starts on the newest version, and then the conversation shows
  only the live conversation — older question-and-answer branches are not mixed in.
- Press `<` to look back: the bubble switches to that version's wording **and the conversation below
  switches to what that version had going on**. Version 1 is your original text, so there is no
  separate "show the original message".
- While you are looking at an older version you **cannot send a new message**: DSH locks the send box
  and tells you why (“Viewing version 1 of the history: press > to return to the newest version before
  sending.”). Pressing `>` restores it — and **pressing Edit also returns you to the newest version
  first**, because an edit always replaces the newest one.
- Looking back is only looking: it changes neither the conversation nor what the model sees, which
  always uses the newest version.
  - Typing `/` in the send box (or pressing the `+` beside it) shows one row named 编辑 / Edit with an
    official edit glyph on its left and “Edit the last message you sent in this session” on its right.
    Accepting it starts editing the **last** message you sent — exactly what that message's own Edit
    button does. While the session holds no prompt of yours, the row is not offered at all.
- After an edit the conversation holds no extra housekeeping rows. Editing no longer registers as a DSH
  command, so the log gains **no command trace row** at all; only the follow-up record that wakes the
  model brings a “Requested continuation” row, which this plugin hides from the view. Sessions edited
  **before** this change still had the old `edit-message …` row, and it stays hidden there too.
  The records themselves stay in the session journal, and if you disable or uninstall this plugin
  those rows show up again.
- Hiding only ever touches this plugin's own two rows: the row you get from pressing DSH's own
  Continue button, and command records such as `/goal` or `/compact`, still show normally.
  When an edit **fails**, its command row stays as feedback, and the send box shows the reason —
  your text and attachments are kept, so you can fix it and send again.
  That reason **follows your interface language**: one sentence in Chinese on a Chinese DSH,
  one in English on an English one.

## When editing is refused

- The model is still answering, or is waiting for your answer or approval: stop that turn first.
- Messages are still queued: let the queue drain or clear it first.
- The send box is in the short window where a message has been sent but not yet accepted: you just get
  a note asking you to wait for it.
- A wording that belongs to another version (it only appears while you are looking at that version):
  saving always replaces the newest version.
- Phase one only edits **ordinary prompts you sent yourself**. Model replies, tool results, injected
  context, skill hints and compaction summaries cannot be edited.

### What the refusal says

A refusal names the reason and the next step, never an internal term — for example:

- “The session is still generating a reply - stop this turn before editing.”
- “Messages are still queued for sending - clear the queue before editing.”
- “That message already left the live conversation, so it cannot be edited in place.”
- “That message is not a prompt you sent; this release edits your own prompts only.”
- “"keepAttachments" must be an array of attachment ids: leave it out to keep every original
  attachment, or pass [] to keep none.”

That last one is worth spelling out: the attachment list has exactly three meaningful shapes —
**leaving the field out** keeps every original attachment, **`[]`** keeps none of them, and a list of
ids keeps only the ones you named. An empty list is not an error.

Why the wording can show up in two languages: DSH hands a command's outcome back as **one plain
sentence** — neither the viewer's language nor a refusal code travels with it — so the command side
carries one bilingual sentence. Two situations then differ, on purpose:

- Editing from the interface (press Edit, then send): the plugin recognises that sentence and repeats
  it in your interface language only, never both languages.
- Typing `/edit {…}` — or the older `/edit-message {…}` — into the send box by hand: the plugin claims
  both spellings itself and submits through the same route, so a refusal is still spoken in **your
  interface language**, and the conversation gains no command-trace row. On the previous path that line
  was DSH's own command row carrying one bilingual sentence (ellipsized when too wide); that row is
  simply gone now — a failure is stated once, above the send box, and nothing is written to the journal.

## How counts work

- **Context**: only messages in the live conversation are counted; the replaced original and rolled-back
  records are excluded, which matches what the model actually receives.
- **Turns**: the edited content occupies the original turn's slot, so no extra turn appears; the model's
  fresh answer counts as a real interaction.
- The session list and the framework's own statistics panels read the journal (which keeps everything,
  replaced and rolled-back records included), so their numbers are larger than "currently live". The
  state this plugin ships to the interface carries both the live prompt turn count and the number of
  records that left the conversation.

## Records and removing the plugin

- The journal is **append-only**: sent messages are never overwriting-edited or deleted. An edit appends
  a "replacement" message that names exactly which records it supersedes, so "what was replaced and what
  rolled back" can always be recomputed from the journal.
- Uninstalling this plugin clears no conversation data, and it stores nothing outside the session.
  On uninstall, a send box that still holds one of your edits gets its pre-edit draft back; if you have
  already typed something else there, it is left alone. Replacement messages already written keep working
  (the model keeps using the live conversation); you just lose the Edit entry point, the version stepper,
  and the send-box lock while viewing an older version. The two housekeeping rows the plugin hides come
  back to DSH's default display.

## Scope

Phase one (0.0.1) implements only "edit a sent user message and roll back what followed". Forking a
conversation, editing model replies, and putting rolled-back records back into the session are out of scope.
