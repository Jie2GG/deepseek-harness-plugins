# SSH manager

Keeps the list of SSH servers this machine can reach, in the settings page: named targets (a host name
or an existing OpenSSH alias), key or password authentication, and a connectivity test you can run in
the browser. The same capability then reaches the conversation through one `ssh_client` tool — the
model picks a server from your sentence and runs commands, lists directories, reads and writes files,
replaces an exact span of text, and moves files on it. Both halves call one implementation, so nothing
the page can do is out of the tool's reach and the other way round. The plugin installs and upgrades
nothing: it calls the `ssh` and `scp` already on this machine.

## Where the page is

Open **Settings** and pick **Remote connections** (远程连接 in the Chinese interface) in the left
navigation; the row carries its own icon and its label follows the language you chose under General.
The page is one scroll, three regions top to bottom:

- **SSH targets**: add, edit, delete, test one, test all. Each row offers only a **Details** switch;
  opening it reveals the probe tail, the `ssh -G` resolution view and copyable diagnostics, so a long
  list still fits one screen.
- **Client parameters**: three override boxes — output ceiling, command timeout, transfer ceiling —
  each naming its unit, its default, its cap, and the number in force right now.
- **Runtime status and details**, collapsed by default: the limits this Host resolved (every ceiling
  written as *in force / default / cap*), what each lane is holding, the temp-file situation, and where
  the inventory and the credentials live.

The three regions share one page state: a probe started in the first one keeps running while you edit
parameters in the second, and opening the third asks the Host for the live numbers again instead of
showing you last read's.

## What the current version does

### The inventory and the address

- One field takes the address: `[user@]host[:port]`, an `ssh://` URL, a bracketed IPv6 literal, or a
  bare name (read as an existing OpenSSH host alias). The display name may be left empty, and then the
  address is the name.
- Jump host, extra `ssh` arguments (one argv entry per line, at most 16) and a note (512 characters)
  sit in a collapsed **Advanced options** section. No port means the client's own default of 22; no
  user means the OpenSSH client decides from its own configuration.
- A profile stores at most **64** targets; when the list is full, **New connection** is held down and
  says why.

### Authentication and secrets

- Each target keeps its own mode: **Key** (ssh-agent, or a private key with no passphrase; fill the
  passphrase field when the key is encrypted) or **Password** (only password / keyboard-interactive is
  offered; publickey is skipped). Older releases also offered **Key + password**: a stored row that
  carries it still shows its old label and still probes exactly as before, it simply cannot be chosen
  or written again.
- When a target names a private key, the plugin adds `-o IdentitiesOnly=yes` so the other keys in the
  agent cannot spend the server's authentication attempts before yours is offered. Name no key and
  nothing is added: the client's own defaults, agent included, stay in charge.

### The connectivity test

- **Test** probes one target; **Test all** covers the first **12** in one round and says plainly how
  many were left untested.
- A probe asks exactly one question: can this credential open an authenticated session. A pooled target
  opens the connection and hangs up (`-N`); a target with sharing switched off still runs one `true` on
  the far side. A pure key probe keeps `BatchMode=yes` and never waits for input; a mode that needs a
  secret is answered by the plugin's own askpass helper, allowed exactly one prompt.
- A probe waits at most `probeTimeoutMs` (**30 seconds** by default; there is no box for it on the page,
  only the plugin configuration), and the dial phase gets a third of that, capped at 10 seconds, so an
  unanswered host still fails fast. A host that answers slowly is not a host that is down: results are
  classified as **reachable / authentication failed / unreachable / host key not trusted / timed out /
  ssh not found / failed**, and the latest outcome is kept on the target with its time and output tail.
- An unknown host key is **recorded on first contact** (`StrictHostKeyChecking=accept-new`): the spawned
  child has no terminal, so a prompt nobody could answer. A key that has **changed** still fails, as
  *host key not trusted*.

### Resolution (no network)

Under a row's **Details** you can press **Resolve**: the local OpenSSH client answers with `ssh -G` what
this address really is — the hostname, port and user it will dial, the identity files it would try and
in which order, the jump host or `ProxyCommand` — with no connection made. When the answer differs from
what you saved, a marker says so, because that is the usual reason for "it works in my terminal but not
here": the resolution reads the configuration of the account that runs the probe.

### Connection sharing

- On one server, the connection the first call opened stays in the plugin's hands and later calls ride
  on it: no second handshake, no second login per command, and one `sshd` working for you at the far end
  instead of one per call.
- At most **8** servers hold a master at once — the least-recently-used idle one is retired first — and
  each master hangs up **5 minutes** after the last call that used it.
- Some servers behave differently once several commands share one connection; for those, switch off
  **Share this server's connection** in that target's advanced section. Every call then dials its own,
  and `get_connection` reports that target as `pool off`.
- Sharing is an optimisation, never a dependency: no private directory, a control path too long for a
  Unix socket (about 100 bytes), or a master the pool decides is unusable all leave the call running on
  its own connection, with the reason written into the result.

### Client parameters and runtime limits

- The three boxes in the second region are only **this profile's overrides**: empty means "follow the
  plugin's configured default", any positive whole number is accepted, and one above the cap is
  **capped** and echoed back rather than refused. Each box says whether it is an override or following
  the default, offers **clear override** when it is one, and refuses to submit a number it cannot read.
- Which program dials is not a setting: `ssh` and `scp` are located by the plugin itself (`PATH` first,
  then the usual install locations).
- The fixed numbers live in the third, collapsed region: targets per profile, remote operations running
  against their ceiling, transfers in flight, background jobs and the slots held back for calls that
  wait, servers allowed to hold a shared connection, how long one idles out, how many targets a
  "Test all" round covers, the connection-test deadline, and the output temp files — how many and how
  much space — plus what the last startup collected from its own temp namespace.

## Using it from the chat

Just ask. The tool's own list already names every saved alias and where it goes, so the model picks one
from your sentence; once it has named a server, the rest of that conversation follows it, so "now check
disk usage" does not need the host again. Adding or removing a target changes what the model sees on the
next turn, with no session restart. The tool is called `ssh_client`; if another plugin already holds that
name it registers as `ssh_remote` and says so in the Host log.

| Action | What it does |
| --- | --- |
| `get_connection` | Lists the saved targets, whether each secret is stored, the latest probe, and which server an unnamed call would use; connects to nothing |
| `exec` | Runs one command line on the server; supports `background`, `tty`, `input`, `as` / `su` |
| `read` | Answers with an `ls -la` listing when the path is a directory, with the file's text when it is a file (plus the size the server reported), and says plainly when nothing is there |
| `write` | Puts text into a remote file; the body travels on stdin, never as an argument; `overwrite`, `append` and `mkdir` are optional |
| `edit` | Replaces exact text; an ambiguous match is refused, never guessed |
| `upload` / `download` | Moves a file or a tree; the local side stays inside this conversation's workspace |

Which calls run at once and which ask you first:

| This call | Outcome |
| --- | --- |
| `get_connection`, `read`, `download` | Runs unasked |
| An elevated command (`as` through sudo, or `su` with the root password) | Always asks — even when the command itself is on the no-approval list; the prompt names the account and which stored secret it will spend |
| A command whose one bare leading program is on the target's **program allowlist** | Runs unasked |
| `edit`, `write`, `upload`, and every other command | Asks first, in your language, naming the server and the exact command or path |
| A target with **agent access** turned off | Refused, and the refusal names that setting |

- The **allowlist** is a no-approval list, not a sandbox and not a limiter: listing `git` only stops
  plain `git …` from interrupting you; it never restricts which arguments `git` gets. Entries are bare
  program names (`git`, `systemctl`), at most 32 of them, and a pipeline, redirect, substitution or
  assignment is not one program, so it is always asked about. A new target's list is empty, which means
  **every** command on it is asked about first.
- **Agent access** is an emergency stop: turned off, every call addressed to that target is refused —
  reads and writes alike — while the settings page and your own terminal keep working.
- The workspace's **full access** governs how freely files may be written; whether an approval is asked
  is a separate switch. A session whose approval policy is *never ask* records every request as rejected,
  decided before anyone could answer, so in such a session the plugin no longer refuses the operations
  that would have asked — it runs them. A hard stop (`agentAccess: off`) stays a refusal either way. A
  profile with **no** approval service (or no session the question can route through) is not that
  standing decision: the ask still reaches the harness core, which refuses it in words that name the
  missing channel — nobody nodding is not the same as somebody nodding.

### Elevation, background and hand-over

- `as: "root"` (or another account) changes identity through sudo, answered with this target's stored
  **login password**; `su: true` reaches root through su, answered with the **third secret slot** —
  root's own password. Both force a pseudo-terminal so the prompt reaches the injected stdin, and the
  secret is injected behind the scenes: it never appears in the conversation.
- The elevation prompt and an `input` body fight over the one stdin, and the prompt reads first: `su`
  with `input` is refused outright, and so is `as` with `input` when a login password is stored. The one
  combination that works is `as` with no stored login password — the plugin runs `sudo -n`, which never
  prompts, so the body arrives intact (which is exactly what a NOPASSWD host wants).
- `background: true` answers with a job id at once; you then read it in pieces with the harness's
  `job_output` and stop it with `job_kill`. A backgrounded command has **no lifetime of its own**: it
  lives until it settles, until `job_kill`, until its conversation goes away, or until the Host exits —
  and all that while holding one of the sixteen operation slots. At most **8** jobs may hold a slot at
  once; the other eight belong to calls that are waiting. A job has no stdin channel, so `as` / `su`
  cannot be combined with `background`.
- A foreground command that runs out of its deadline is **no longer killed**: by default the running
  command is handed to the job registry, answering `status: promoted` with a job id, and the output
  produced before the deadline comes back with it (that is not "truncated" — the stream is still being
  written, and `job_output` reads it from the beginning). Only when the hand-over is refused (this
  conversation's job allowance is full) does the old kill happen, and the result says which of the two
  occurred. The configuration key `promoteOnTimeout` decides, and it is on by default.

### Output ceilings and spill files

- Each stream (stdout and stderr separately) keeps **64 KiB** in memory by default; the page, the target
  or a single call can move that number, capped at **4 MiB**. Beyond it the answer is clipped, but the
  subprocess provider writes the **whole** stream to a file of its own, and the result names that path
  (`stdoutSpillPath` / `stderrSpillPath`) — so "truncated" is a pointer, not a loss.
- Two cases leave no file to read: `maxSpillBytes` set to 0 (the answer says so), or a stream longer than
  that number (the file is abandoned at the limit and only the in-memory tail survives). This plugin only
  controls the *asking*: each Host process carries one on-disk budget (**1 GiB / 64 files**), shared by
  every server and not split per conversation, and it is a **stopping threshold, not a hard cap** — once
  it is passed the next command keeps only its tail, and its answer says the budget decided that, not a
  misconfigured ceiling.

### Reading, writing and editing

- One `read` round trip answers whether the path is a file, a directory or missing; the server decides
  listing versus text, and a clipped file answer still carries the true size the server reported so you
  know what was left behind.
- `write` **does not overwrite** an existing file by default (it is refused, with a hint to pass
  `overwrite`); `append` appends; `mkdir` creates the parent directory first by default.
- `edit` reads the file, computes the replacement locally and writes the result back, so the matching
  rules are the same as a local edit: exact, non-overlapping, and an ambiguous match is refused (unless
  `all` replaces every occurrence or `replaceFirst` takes only the first). Before truncating it leaves a
  `<path>.dsh-bak` copy (pass `backup: false` to skip that), then it compares the file's **version**
  (inode, size and nanosecond mtime) before writing, and after writing it checks both the byte count and
  the **SHA-256 of the bytes this call sent** — a matching length is not matching content.
- The `verdict` in the result says how far the server can prove what the file holds now: `landed`
  (digest proves the intended content), `intact` (still the content this call read), `restored` (the copy
  went back and digests as the content read), `unrecoverable` (neither, and nothing to put back),
  `unknown` (the server could only count bytes, or never answered — never read this as success). With
  `contentVerified: false` the plugin cannot say what the file contains: read it.
- When the server states no usable SHA-256 (no `sha256sum`, no `shasum`, no `openssl`, or a value that is
  not 64 hex characters), the edit is refused **before** the copy and the truncate, and the file stays
  exactly as it was: a write that cannot be checked after it lands is a bet the reader cannot audit.
- A file larger than the read ceiling is refused by `edit` — it could not see all of it — with a hint to
  replace the whole file with `write`.
- `dryRun: true` only previews: the match is counted by the real rules and a diff of at most 80 lines
  comes back (marked when cut short), with no write and no backup; an ambiguous match is refused here
  just as it would be on a real write. On a server that cannot state a version, the preview says the
  write it previews would lose that check.
- In a cancelled `edit`, the repair step is not killed by the same cancellation signal: you cancelled
  this edit, not the promise that the file stays whole.

### Uploading and downloading

- Local files stay inside **this conversation's workspace**: a path outside it, or one that walks out
  with `..`, is refused before anything moves.
- A single file's ceiling is enforced **against the bytes as they move**: the count happens on this end,
  so a file growing mid-copy is stopped at the line and the answer reports how many bytes had crossed,
  not what a `stat` once quoted. A tree still rides `scp -r` (for its layout and symlink semantics) and
  its ceilings are **pre-checks**: an upload walks the local tree, a download enumerates once on the
  server, and both are bounded by **500 files** and **512 MiB** cumulative as counted at that moment.
  The result's `limitMode` names which kind answered — `in-flight` and `pre-check` are different
  promises.
- A copy may not exceed **32 MiB** by default (capped at 512 MiB), and it runs on its own clock:
  **5 minutes** by default, 30 at the cap, never borrowing the command's 30 seconds; a stopped copy says
  how many bytes had moved. `timeoutMs` is a budget **per remote child**, not one shared clock: an upload
  asks the server more than once (pre-check, copy, publish), so a call that runs out at every step can
  take several times that number before it answers.
- Both directions protect what already exists where they land: a download writes a sibling named
  `<name>.dsh-part-<random>` and renames it into place only after a clean finish, so a copy that was
  cancelled, timed out, refused by the ceiling or died halfway leaves no half file; an upload puts the
  complete payload in a temp file on the server and then takes the final name — **through** an existing
  destination (keeping the inode, mode, owner and every hardlink), or by rename for a fresh name, where
  the source's permission bits are re-applied through the server's umask (that is what keeps an uploaded
  script executable). An upload refused for size removes its temp file; a recursive download into a
  **non-empty** directory is refused before anything moves.
- A downloaded file shows up in this turn's change list the way an edited workspace file does: the plugin
  asks the file pipeline for permission before the copy starts. Note that only the first change to a path
  in a turn keeps a before-image, and sub-agent sessions are not recorded.
- A full lane is answered honestly: the result names which lane (transfers or jobs), its ceiling and the
  way out, and not one byte moved. Only `get_connection` and `read` are declared safe to run in parallel;
  everything that changes something runs one at a time.
- When a copy is stopped, the local `ssh` / `scp` child is waited through its TERM→KILL grace (2 seconds
  by default) before it is given up on. A server-side process left blocked on a pipe nobody answers is
  cleaned up by one more short, bounded, best-effort command that names it by pid and checks its identity
  (pid plus kernel start time) before touching it; when the identity cannot be checked it is left alone,
  and the outcome — killed / gone / unverifiable / somebody else's process — is written into the result's
  `notes`. Whether a server-side process dies with its channel is still the server's choice.

## Where your data is kept

The inventory belongs to the plugin: it lives in the plugin's own `ssh_targets` storage domain, which the
default backend writes as `$DSH_HOME/storages/ssh_targets.json`. The profile's `cordis.patch.yml` carries
only the plugin row this bundle inserts, so saving on the page neither rewrites your patch file nor
restarts the plugin. The same file records which target each conversation chose; deleting a target clears
the choices that pointed at it.

**Uninstalling does not erase data.** After removing the bundle both of these stay where they are:

- `$DSH_HOME/storages/ssh_targets.json`: the inventory, this profile's overrides and the session choices;
- the `ssh`-scoped records in `$DSH_HOME/.credentials.yaml`: each target's password, passphrase and root
  password.

To remove everything, stop the Host, delete that JSON file and drop the `ssh/…` entries from the
credentials file (or forget them one by one in the host's credential manager). Backups have to cover
`$DSH_HOME/storages/`; the patch file alone is not enough. The control sockets and the askpass helper live
in the plugin's private directories under the system temp directory, and they go away with the plugin on
unload — nothing to back up, nothing left behind. Residue from a Host that was killed outright is
collected by the next startup, judged by the process identity in the directory name.

## Passwords and passphrases

Secrets live in the Harness credential store — the private file `$DSH_HOME/.credentials.yaml`, readable
only by its owner — addressed as `ssh/<target id>-password`, `ssh/<target id>-passphrase` and
`ssh/<target id>-root`. They never enter the plugin's own JSON, never the profile's patch file, and never
travel back to the browser:

- An empty secret box means "keep the stored value"; the stored value is removed only when you tick
  **forget the stored value**.
- The list and the tool results report presence only, never a value.
- Deleting a target forgets its three slots; if the credential store does not answer, the page says the
  target is gone but the secret was not removed.
- A password typed into an unsaved form is used once by **Test before saving** and is stored only when
  you press Save.
- `ssh` reads the secret through the plugin's askpass helper rather than a terminal or a command line, so
  it never appears in the process list; the private key itself is still referenced only by path. A
  passphrase prompt is answered **only** by the stored passphrase and a login prompt only by the stored
  password — the two no longer fall back into each other. When a command is elevated, the password
  travels as that command's own stdin through the already-encrypted channel: invisible in the
  conversation, in the logs and in the process table.
 - The helper relies on `SSH_ASKPASS_REQUIRE`, which OpenSSH added in **8.4**. On an older client
   nobody can answer that prompt: the probe comes back as an authentication failure or a timeout, and
   such a target is reachable only through ssh-agent or a key with no passphrase.

Two honest limits: that file is readable by your own operating-system user, and the agent's tool process
runs as the same user, so a stored secret is private **from other users**, not hidden **from the agent**.
And the page's own connectivity test only opens the connection as far as a successful login; the wider
use of these credentials — commands, edits, transfers — happens in the conversation, under the approval
rules above.

## When your terminal connects but the page does not

A probe is not your terminal's session. It runs as the account that owns the Harness Host process — the
one that started Harness, not necessarily the one typing `ssh` — and that account has its own
`~/.ssh/config`, keys, `ssh-agent` and `known_hosts`. So:

- an alias that works in your terminal may resolve elsewhere for the Host account, or not at all;
- a key you reach through your own shell's agent is not in that agent;
- a host you trusted by hand in your terminal is not trusted there because of it — the first probe
  **records** it rather than asking.

The row's **Resolve** answer is the Host account's view, which makes it the cheapest thing to compare
against. The stored-password path depends on none of the above and authenticates on its own.

## What the page never touches

- `~/.ssh/config`, keys and agent sockets: read by `ssh` itself, never written by the plugin.
- `known_hosts`, with one exception: an unknown host key is **recorded on first contact** (`accept-new`),
  because a probe has no terminal to ask in. A **changed** key is still refused, never silently replaced.
- The `ssh` program: not installed, not upgraded; a missing one is reported as an outcome.
- The profile's `cordis.patch.yml`: a save on the page writes the storage domain and the credential
  store only.
- The plugin also never restarts the Host and never changes your session's permission settings.

## Configuration

The plugin row this bundle inserts does read the keys under `config:`. Every knob is a *default plus a
cap* pair, and all of them are live (a change reaches the next call, no restart). A key you leave out is
its default:

| Key | Default | Cap default | What it governs |
| --- | --- | --- | --- |
| `timeoutMs` / `maxTimeoutMs` | 30 s | 300 s | The deadline for one foreground remote command, and the largest any source (page, target, single call) may ask for |
| `outputBytes` / `maxOutputBytes` | 64 KiB | 4 MiB | Bytes of each stream (stdout and stderr separately) kept in memory |
| `maxSpillBytes` | 64 MiB | — | How large the full-stream spill file may be; 0 means no spill file at all |
| `transferBytes` / `maxTransferBytes` | 32 MiB | 512 MiB | The byte ceiling for one file or tree |
| `transferTimeoutMs` / `maxTransferTimeoutMs` | 5 min | 30 min | The deadline of **each remote child** in a copy; a transfer's own `timeoutMs` reads as "how long I will wait for this copy" |
| `maxTransferFiles` | 500 | — | Pre-check cap on the file count of one recursive transfer (counted at walk time) |
| `maxTransferTotalBytes` | 512 MiB | — | Pre-check cap on the cumulative bytes of one recursive transfer (the same walk-time sum) |
| `maxConcurrentTransfers` | 2 | 16 | How many copies may hold one of the sixteen operation slots at once — transfers must not starve commands |
| `maxRunningJobs` | 8 | 8 | How many background jobs may hold a slot at once. This cap is not a choice: eight of the sixteen slots stay held back for calls that wait, and a larger setting is clamped back with a note |
| `probeTimeoutMs` | 30 s | — | How long one connectivity test waits (no box for it on the page) |
| `statTimeoutMs` | 10 s | — | The deadline of the "how big is this file" pre-check a copy asks first |
| `promoteOnTimeout` | on | — | Hand a foreground command that runs out of time to the job registry instead of killing it |
| `graceMs` | 2 s | — | Grace a child gets between SIGTERM and SIGKILL |

Three things worth knowing:

1. The three boxes on the page are only **this profile's overrides**. The order a ceiling resolves in is
   *this call → the target's own value → the profile's override → the configured default*, and the
   configured cap sits above all four. Anything the cap pulled down is named in the result's `notes`.
2. Raising `maxTimeoutMs` above 300 seconds does not immediately let a call run that long: the **tool
   call budget** the plugin declares to the harness is fixed when the tool registers, and a Host restart
   is what moves it. Until then the harness answers first with its own `tool call timed out`, instead of
   the plugin's classified sentence.
3. When a configured cap sits below its default, the plugin raises the cap to the default and says so in
   the notes rather than silently running with the smaller number.

## Limits of this release

- A foreground remote command waits for its result in one go: **there is no terminal you can type into**.
  You can ask for a pseudo-terminal (`tty`), feed answers (`input`) and push a long command to the
  background and poll it — what is missing is a live interactive session, and a command that keeps
  running on the server after this conversation ends (that needs `nohup` or a systemd unit, which `exec`
  can write for you).
- A pooled master is a process `ssh` itself put in the background, not a child the plugin still watches.
  On unload the plugin closes the masters it knows about; when the Host is killed outright, the
  server-side session survives until its 5 minutes of idleness expire. The pool belongs to the Host
  process, not to one conversation: two conversations reaching the same server share its connection —
  which is the point, and also why a server reached through a jump host stays warm for the other one.
- The page's probe goes only as far as login: it never runs your command, so it cannot tell you that a
  remote shell is broken (only a target with sharing off runs a `true` on the way). And while a shared
  connection is still warm the probe answers *reachable* straight away, because the question changed:
  "does this credential have an authenticated connection right now". Change a credential and the socket
  name changes with it, so the next probe logs in again for real. Running commands is the `exec` action's
  job.
- Editing and writing are a **confirmation flow, not a transaction**: the window between noticing a
  change and making one is down to two shell builtins, but it is still a window, and two concurrent
  writers can still overwrite each other.
- A recursive transfer's ceiling is a pre-check (see above), not a byte-by-byte gate, and `scp -r` never
  reports how much it carried; when that happens the result's `notes` say the bytes of this copy were
  never counted.
- When the plugin package is replaced in place, a running Harness keeps using the old Host modules until
  it restarts: before that the agent has none of the new tool behaviour and the new deadlines and ceilings
  are not in force. The settings page and the composer row are browser-side and update themselves.
- The only interface is this one settings page (three regions, the third collapsed). Everything in the
  conversation goes through the `ssh_client` tool, whose calls render with the host's default tool row
  like every other tool; there is no server menu in the composer any more.
- The page needs the Host's `/api` carrier, a subprocess provider, the storage-domain facility, the
  credential store, the tool registry, and mounted `fs` and working-directory services. A profile missing
  any one of them leaves the plugin inactive there rather than throwing.

## Planned behaviour

1. An interactive terminal session you can type into in real time.
2. Reading host aliases out of `~/.ssh/config` as a suggestion list.

Neither is implemented, and their interfaces may still change.
