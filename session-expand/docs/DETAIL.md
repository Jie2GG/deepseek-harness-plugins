# Session Expand

**Audience**: people using the DeepSeek Harness web interface.

This plugin adds one small thing to a conversation: **you can edit a message you already sent**.

## How to use it

1. Open a conversation in the web UI and find a message you sent.
2. Hover over the message (earlier ones reveal their action row only on hover) and press the
   **pencil icon** in the action row — that is Edit. DSH's own copy control and timestamp sit
   beside it, so the row looks the way it does without this plugin.
3. That very bubble turns into an editable one: it spans the full column and already holds the current
   text, so just change it to what you meant.
4. Under the editor it says how many records will leave the live conversation once you save. Press
   **Cancel** (or Esc) to back out.
5. Press **Send** (or Ctrl / Cmd + Enter) to apply it.

What happens:

- The new text **takes the original message's place**. It is not a second copy of your question.
- Everything after that message — the answer it got, later questions and answers — **leaves the live conversation**: the model no longer sees it and is not influenced by it.
- The model **answers again**, starting from the edited text.

Example: with `you A → model A → you B → model B → you C → model C`, editing B into B' leaves the live conversation as `you A → model A → you B' → a fresh answer`. The old `model B`, `you C` and `model C` no longer take part.

## What you see

- The edited message carries a **version stepper** left of its timestamp: `< 2/2 >` (which version you
  are viewing / how many versions exist). It opens on the newest version, and at that point the
  transcript shows only the live conversation — the answers from the superseded version no longer sit
  in the middle of it.
- Press `<` to look back: that bubble switches to the older wording **and the conversation below it
  switches to what that version actually produced at the time**. Version 1 is your original text, so
  there is no separate "show original" control any more.
- While you are looking at an older version you **cannot send a new message**: DSH's own composer is
  locked and tells you why ("Viewing version 1 of the history: press > to return to the newest version
  before sending."). Press `>` to return and it unlocks again.
- Looking back is only looking: it changes neither the conversation nor what the model sees. The model
  always works from the newest version.
- Nothing extra clutters the transcript after an edit. DSH writes two records to make the edit happen
  (a command trace and the continuation record that wakes the model); this plugin hides **the two rows it
  produced**, so you never see lines like `edit-message …` or "Requested to continue generation".
  Both records stay in the session journal, and they show again if you stop or uninstall this plugin.
- The hiding is limited to those two rows of its own making: the hint line you get from pressing DSH's
  own "continue generation", and command traces of other commands such as `/goal` or `/compact`, still
  appear. When an edit is refused, its command line stays visible too, so you can read why it failed.

## When editing is refused

- While the model is answering, or is waiting for your approval or answer: stop this turn first.
- While messages are queued for sending: clear the queue, or let it run out.
- A wording that belongs to another version (it only appears while you look back at that version): saving always replaces the newest version, never the one you are browsing.
- Phase one edits the **text of your own ordinary prompts** only. Model replies, tool results, injected context, skill prompts and compaction summaries are out of scope.

## How the counts behave

- **Context**: only the messages in the live conversation are counted. The replaced original and the rolled-back records do not add context, which matches what the model actually receives.
- **Rounds**: the edited text keeps the original round, so editing does not add a round; the model's new answer counts as its own interaction.
- The session list and Harness' own statistics panels read the durable log, which keeps every record including replaced and rolled-back ones, so their numbers are larger than the live view. This plugin publishes both counters of the live view — active prompt rounds and rolled-back records — in the state it sends to the interface.

## Records and uninstalling

- The log is an **append-only journal**: a sent message is never overwritten or deleted. An edit appends one replacement record that names every record it supersedes, so "which message was replaced and which were rolled back" can always be recomputed from the log.
- Uninstalling this plugin clears no conversation data, because it stores nothing outside the conversation. After removal, replacements already in the log keep working (the model keeps following the live conversation); you simply lose the Edit entry, the version stepper, the composer lock that goes with looking back, and the two operation rows this plugin hides appear again as DSH normally shows them.

## Scope of this release

Version 0.0.1 implements "edit a sent user message and roll back everything after it". Forking a conversation, editing model replies, editing attachments or images inside a message, and restoring rolled-back records are not part of this release.
