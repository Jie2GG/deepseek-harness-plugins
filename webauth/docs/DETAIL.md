# WebAuth login gate

> In one line: a **username and password door** in front of the DSH Web panel — nothing is reachable before someone signs in, and after that the data is separated per signed-in user.
>
> Use it when you expose the panel to a LAN or the public internet and want a front authentication layer that also keeps different users from seeing each other's sessions.

## What changes

| Where | After enabling |
|---|---|
| Opening the panel in a browser | Every page request redirects (302) to the login page, API calls return 401, and the live channel (WebSocket) handshake is refused until someone signs in |
| Settings → Users | Everyone edits their own nickname and password and manages their TOTP and passkeys; admins also add or remove users, reset passwords and clear someone else's passkeys |
| Settings → Models | Everyone manages the provider / model / API key rows that belong **only to them**; a key is usable only after its owner unlocks the session, and neither the server nor an administrator can read it in plaintext |
| Other settings pages | Ordinary users are mostly read-only: they see the inventory but cannot write deployment-level settings, install or toggle plugins, or create agent presets |
| Sessions and workspaces | Ownership is recorded on creation; listings show only your own, addressing someone else's object returns 403, admins are unrestricted |

Copy is bilingual (中文 / English) and follows the panel language immediately; the server-rendered login page follows the browser language.

The whale in the login backdrop is a **verbatim port of the host's own new-session PixelWhale** —
not the similarly-shaped logo mark. `scripts/extract-whale.mjs` reads every fact from the host
sources: the 137-frame atlas (192×108 cells, 12 columns), `activeOpacity 0.65`, `fontSize 7`,
`frameRate 24`, `rippleDurationMs 5700` and the sixteen code phrases, the scene sizing formula,
and the canvas look (`.18` opacity, `grayscale(1)`, the `label-secondary` / `label-primary` inks,
even the monospace font stack — swap that and the lettering stops matching). Together with the
atlas sha256 it generates the checked-in `src/login-whale.ts`, which `tests/whale-artwork.test.mjs`
then uses for a three-way audit: snapshot ↔ host sources ↔ our build output.
The mark to the left of the brand row is also the host's official artwork, taken verbatim from
`ui-primitives/src/client/FishLogo.tsx` (the 23.16×17.04 viewBox and the silhouette path are
extracted into the same snapshot by `scripts/extract-whale.mjs`; height keeps the host ratio so
the whale is never squarified) and painted with `currentColor`, matching the wordmark — visible in
both themes. The host's own `favicon.svg` hard-codes `fill="#000"`, which would simply vanish on
a dark background, so that file is not used.
Rendering is frame-by-frame on a canvas: the atlas's red channel drives each dot radius and the
green channel its alpha, and the whale alternates between the **dot matrix and code-text fill**,
each burst lasting 5.7s before the canvas clears — the same semantics as the host.

Three deliberate deviations, all written down, and none of them touches the playback mechanics:

1. The host plays **on a blank-space click**; a login page has no blank space worth clicking, so
   ours plays once on load.
2. The deployment asked for continuous swimming, so after each burst we wait a 1.4s breather and
   simply call the host's own `play()` again — the 5.7s burst length, the dot-matrix ↔ code-text
   alternation, the auto-clear and the reduced-motion refusal stay exactly as ported, with no second
   animation invented. Both switches live on the canvas as `data-whale-autoplay` / `data-whale-loop`,
   and the port re-reads them on every schedule tick: the acceptance script just drops the attribute,
   the loop stops mid-page, and the host's one-shot semantics get measured on the same page — no
   second build needed for tests.
3. The atlas ships as a data URL inside `/auth/whale.js`, because the login page is anonymous and
   cannot reach the host's post-login package-asset routes.

Under `prefers-reduced-motion: reduce` the ported `moving()` check still applies — nothing paints,
not even on click. The canvas is pure decoration: `aria-hidden`, `pointer-events:none`,
`z-index:-1` (matching the measured host value), with inks copied from the same host aliases per
theme (`rgb(97,102,107)` light, `rgb(207,211,214)` dark).

Below the divider at the very bottom of the card sits the *hint* (how passkeys can be used, or an
actionable warning when the current address cannot serve them). The old `访问受保护` /
“Protected access” line is gone: it was an assertion, and panels are commonly reached over plain
HTTP locally, where “protected” invites exactly the wrong reading (a public deployment must sit
behind an HTTPS reverse proxy — see the operations guide). Encryption is now stated only as a
fact, via an HTTPS marker rendered when the request really is on a secure channel. And when there
is no hint at all, the whole footer — divider included — is not emitted, so the card never ends
with an orphaned rule.
The three decorative wave lines that used to sit behind the card are gone: the whale alone carries
the backdrop now, and two overlapping faint textures (a dot matrix plus hairlines) only made the
page read dirty. The `--wave` token that nothing else used went with them.

## First sign-in

When the user table is empty the plugin creates the administrator account **`root` (role `admin`)** and writes its random password to two places:

1. the panel console log (lines starting with `[webauth]`);
2. `webauth-bootstrap.txt` in the panel process's working directory (or in the directory set by `DSH_AUTH_DATA_DIR`).

Change that password right away under Settings → Users; the bootstrap file deletes itself once any user changes a password.

## Ways to sign in

| Account state | Accepted second factor |
|---|---|
| Two-factor off | username + password; passkey |
| Two-factor on, TOTP bound | username + password + code; passkey |
| Two-factor on, passkeys only | username + password + one passkey; passkey (no username needed) |

- **TOTP**: RFC 6238, bound by scanning the QR code with Google / Microsoft Authenticator or by typing the key. Removing the token afterwards requires a current code.
- **Passkeys (WebAuthn)**: a fingerprint, face or device PIN instead of a password; an account can hold several. One-tap sign-in without a username is supported, and a phone can bind by scanning the QR code the browser shows. The private key never leaves the device — the server stores public keys only.
- **New accounts come from an administrator**: Settings → Users → "Create user" takes a username and
  an initial password, with an optional nickname. Since 0.0.3 **self-service registration and
  invite codes are gone** — `/auth/register`, `/auth/register/success` and the three invite endpoints all
  answer 404. Invite codes issued before the upgrade stay in the credential record `webauth/invites`
  unread; delete that record by hand if you want it gone.
- While two-factor is on and only one passkey remains, that passkey cannot be deleted (it would lock the account). A lost device is rescued by an admin clearing that user's passkeys.

## Hard address requirements for passkeys

These are browser rules the plugin cannot work around:

| Origin | Passkeys |
|---|---|
| `https://your-domain` | ✅ recommended production shape (TLS terminated at the proxy) |
| `http://localhost:3080` | ✅ use `localhost` on the same machine |
| `http://127.0.0.1:3080` | ❌ Chrome rejects an IP literal as the RP ID; the panel tells you to use `localhost` |
| `http://lan-ip:3080` | ❌ plain HTTP is not a secure context and an IP cannot be an RP ID |

Everything else (password + TOTP, user management, isolation) works on any address.

## How far the isolation reaches

- **REST / RPC**: the policy is enforced per endpoint on the host side; the UI is only its presentation. Unknown endpoints are refused for ordinary users.
- **Live channel (WebSocket)**: the host treats this channel as single-user — it pushes **every** workspace and session to every connection. The gateway therefore proxies the upgrade and adjudicates in both directions: downstream frames belonging to someone else are dropped or trimmed, and an unauthorised upstream subscription is never forwarded. Admins are unrestricted. Troubleshooting escape hatch: `DSH_AUTH_MUX_PROXY=0` (the leak **comes back** when you use it).
- **Private API keys**: sealed with a password-derived key, so the host cannot decrypt them while the session is locked, and an admin can never read another user's private configuration. Balance checks say "unlock first" by design.
- **Ceiling**: the plugin does not change DSH's process permission model and cannot isolate a third-party plugin's own data. The host principal model is still single-machine; cross-user separation lives in this plugin's policy and projection layers. True multi-tenancy needs host support.

## Install and remove

```bash
dsh plugin --profile web add @jie2gg/dsh-plugin-webauth   # or an absolute local directory
# restart the panel once: bundle layers apply at startup

dsh plugin --profile web remove @jie2gg/dsh-plugin-webauth
# restart and the gate, settings pages and client module are gone; account data is kept
```

Requirements: DSH `>=0.2.3-alpha.3 <0.3.0` (web profile) and Node `^22.19.0 || >=24.0.0`. Runtime dependencies (`@simplewebauthn/server`, `qrcode`, `ws`) are installed with the bundle.

## Operations switches (environment variables)

| Variable | Effect | Default |
|---|---|---|
| `DSH_AUTH_DATA_DIR` | Put state files (sessions, audit log, bootstrap file) in their own directory | panel working directory |
| `DSH_AUTH_MAX_FAILS` / `DSH_AUTH_LOCK_MS` | Per-source-IP lockout threshold and duration | 5 / 30 s |
| `DSH_AUTH_TRUST_PROXY` | Set to 1 behind a reverse proxy so rate limiting counts real client IPs | 0 |
| `DSH_AUTH_MUX_PROXY` | Set to 0 to pass the upgrade straight to the host (troubleshooting only; the leak returns) | proxied |
| `DSH_AUTH_RP_ID` / `DSH_AUTH_ORIGIN` / `DSH_AUTH_RP_NAME` | Pin the passkey relying-party ID, origin and display name | derived per request |
| `DSH_AUTH_DEBUG_STREAM` | Set to 1 to log every frame decision | 0 |

Session tokens are stored only as SHA-256 hashes, and unexpired sessions survive a restart. Delete `webauth-sessions.json` after stopping the panel if you require a fresh sign-in on every restart. Admin actions and denied attempts are appended to `webauth-audit.jsonl`.

## Questions

- **No self-service password reset**: the sign-in page only notes that an administrator can reset it
  (there is no e-mail recovery — the email field was removed in 0.0.5 and a verification-code channel
  never existed). Ordinary users get a new password through Users → ⋯ → Reset password.
- **Forgot the admin password**: delete the `webauth/root` record from the host's `~/.dsh/.credentials.yaml` and restart; a new `root` is bootstrapped (that account's TOTP, passkeys and profile are lost). Any other user's password can be reset by an admin.
- **A deleted username cannot be reused**: deleted names get a permanent tombstone so a new account cannot inherit the old ownership records. Choose another name.
- **An ordinary user taps Approve and the panel keeps reconnecting**: the live channel must stay proxied; remove `DSH_AUTH_MUX_PROXY=0`.
- **Authentication only, no isolation**: always enabled in this version. To widen a specific endpoint, a host plugin registers a rule through `uiAuth.registerPolicy()` (see `docs/ARCHITECTURE.md`).

## Interface preview

| Login page with the official brand mark, passkey entry and whale backdrop | System administration · Users tab (add user + user list) |
|---|---|
| ![Login](../assets/screenshot-login.png) | ![Users](../assets/screenshot-users.png) |

| My account tab · passkey section | Per-user models |
|---|---|
| ![Passkey](../assets/screenshot-passkey.png) | ![Models](../assets/screenshot-models.png) |


> The screenshots come from a throwaway demo instance of the upstream project (the register and guide pages were
> photographed before 0.0.3 removed them) and contain no real account data. Passkey surfaces only render fully on `localhost` or on a domain over HTTPS.

## Provenance

This plugin is a functional port of [`dsh-ui-auth`](https://github.com/0QwQ0/dsh-ui-auth) v0.7.2: the whole user store, TOTP, WebAuthn, per-user encrypted model storage, policy and audit logic came across unchanged — the "administrator shares a model with named users" capability was removed here in 0.0.4 (see the changelog), while the transport layer was rewritten against the host seams of DSH 0.2.3 (the ones upstream
  depended on were removed in 0.2.2-rc.2 — no more wrapping the `node:http` listener, instead the `webServer` route table, the `webserver/request` and `webserver/upgrade` waterfalls, a `connection.authentication` credential verifier, and in-process dispatch with a Peer the plugin mints itself. The upstream release history is kept in `docs/UPSTREAM-CHANGELOG.md`.
