# Model Expand

For users. Developer notes and layout: [README.md](../README.md).

## What it is

Model Expand adds capability to the model layer of DeepSeek Harness: what models are offered,
where a model list comes from, and how a single model call behaves — strengthened outside the host.

## The problem it fixes

- Node's built-in `fetch` — which DSH's model adapters use — gives up after **300 seconds** with no
  response headers, or after 300 seconds of silence between response-body chunks
  (`UND_ERR_HEADERS_TIMEOUT` / `UND_ERR_BODY_TIMEOUT`).
- Servers such as Ollama and LM Studio really do stay silent that long while a model thinks or emits
  a large tool-call argument (say, the whole contents of a file for `write`): slow model plus big
  output equals a failure at five minutes.
- DSH's own two knobs do not fix this. `streamIdleTimeoutMs` is DSH's watchdog and `timeoutMs` is the
  SDK's request timer, so raising them only changes the message from `pi-ai stream idle timeout` to
  `Failure reason: terminated` — the five-minute wall stays.
- llama.cpp's `llama-server` sends a ping every 30 seconds by default, so that backend usually needs
  no plugin.

## Where to change it

Open **Settings → Models** and scroll past the provider rows and the **Add provider** control:
there is a row called “Request timeouts” with **one** number field (milliseconds), and under it the
list of custom providers this save will touch. One number sets **four places at once**:

| Where the number goes | What it controls |
| --- | --- |
| `headersTimeoutMs` on `model-expand` | how long the process-wide fetch may wait for response headers |
| `bodyTimeoutMs` on `model-expand` | how long the response body may stay silent between chunks |
| `timeoutMs` on every custom provider | that provider's own HTTP / SDK request timeout |
| `streamIdleTimeoutMs` on every custom provider | that provider's in-stream idle watchdog |

Those last two are the cure for “DSH's own watchdog fires first”: it used to mean hand-writing a
patch block per provider; now one field covers them all. Only those two fields are touched —
a provider's baseURL, model list and credential reference stay exactly as they were.

Press **Save** and it takes effect immediately — **no DSH restart**: once the write lands in the
host's configuration document, the plugin re-applies both timers on the spot, and the host log
grows one line such as `model-expand: headers … ms, body … ms (process-wide)`.
The new values apply to the **next** request: a request already in flight keeps the timers it was
dispatched with — they are not lengthened or shortened mid-request.

After a save the row states what happened to the providers (which were set, or that their overrides
were removed). If somebody else changed the provider document first, the write is refused by the
revision fence, retried once unconditionally, and — if that fails too — says so plainly instead of
claiming success.

Three spellings worth remembering:

- **Empty**, or **Restore default** = all four overrides are dropped: this plugin falls back to
  30 minutes and each provider loses those two keys, reverting to pi-ai's own default (300 seconds).
  The “Customized” marker disappears with it.
- **`0`** = the same path as empty, i.e. “not provided”. It cannot mean “off” on the provider side,
  because pi-ai's `streamIdleTimeoutMs` takes only positive values, so 0 clears instead.
- Negative or fractional values are refused on the spot and never reach the configuration.

If the two keys were set to different numbers by hand in the patch file, the field shows the
header-timeout value and the hint spells out **both current values**, saying that saving will
unify them to the number you entered.

When the profile is read-only, the field is disabled and the form says why. If only the provider
document is unwritable, this plugin's own two fields still save and the row says the providers were
not updated. Disable or remove the plugin and the whole row — styles included — disappears, leaving
the Models page exactly as it was.

## One place to edit

With this plugin installed, **the Plugins page no longer lists its own copy of this form** for the
row: the timeouts are edited from the Models page only, so two editors cannot fight over the same
document. Editing the file works just as well — in that profile's `cordis.patch.yml` (for a plain
`dsh web` launch that is `~/.dsh/profiles/web/cordis.patch.yml`):

```yaml
- id: model-expand
  config:
    headersTimeoutMs: 3600000   # response headers
    bodyTimeoutMs: 3600000      # body chunks
```

Saving from the interface writes that same section — both keys in one atomic write. A hand-edited
patch may still keep the two values apart; the next save from the interface unifies them.
A restart afterwards honours the file either way.

**One difference worth knowing**: editing the file changes only this plugin's own two keys —
it does **not** fan out to the providers. Writing the provider fields happens when you press Save in
the interface, so make one save there whenever you want the whole set aligned.

## Per-provider values without the interface

If you would rather not open the UI, a single provider can still be configured in the file:

```yaml
llm-pi-ai:
  providers:
    ollama:
      streamIdleTimeoutMs: 1800000
      timeoutMs: 1800000
```

The difference is granularity: the file sets one provider at a time, while the interface field gives
every custom provider the same number (the last save wins).

## What you should know

- This is **process-wide**: every `fetch` that goes through the global dispatcher gets the looser
  limits — model calls, web search, HTTP MCP servers, cloud providers. `web_fetch` is unaffected
  because it builds its own per-request agent.
- The price is that a genuinely dead connection also takes the configured time to be noticed.
  On a single-user machine that is fine; think twice on a shared host. Once these are raised, DSH's
  own idle watchdog is the only remaining backstop for a hung model server.
- It does **not** replace the routing the host installed. DSH 0.2 installs a per-request router from
  `HTTP_PROXY` / `HTTPS_PROXY` / `NO_PROXY` before plugins mount, and this plugin only wraps timeouts
  around it — routing and connections stay the host's. Only when you set `NODE_USE_ENV_PROXY` does the
  plugin build undici's proxy-aware agent instead (matching Node's own behaviour), in which case DSH's
  proxy rules are swapped for undici's; DSH 0.2 does not need that variable.
- It is a stopgap. When DSH exposes these timeouts itself (its pi-ai dependency already accepts a
  custom `fetch`), this layer should be retired.

## Disabling and uninstalling

Disabling or removing the bundle takes the wrapper off and hands back the dispatcher that was
installed before it (as long as nobody installed another one afterwards). The plugin writes no config
file, creates no storage directory and stores no credentials, so there is nothing left to clean.

## Origin

The timeout feature is a port of the upstream
[`dsh-fetch-timeouts`](https://github.com/d3vmeh/dsh-fetch-timeouts) plugin (MIT, v0.1.1); the Models
page row and the apply-without-restart behaviour are this repository's own work. The list of changes
and the attribution live in this plugin's README under “许可证与致谢”.
