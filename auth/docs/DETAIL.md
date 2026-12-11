# Auth — a sign-in gate in front of the Web UI

> **Audience:** users and operators. This document covers **what changes once the plugin is installed,
> how you sign in, how far the per-user separation reaches, and what an uninstall leaves behind**.
> The threat model is in [SECURITY.md](SECURITY.md), environment variables and backup/restore in
> [OPERATIONS.md](OPERATIONS.md), navigation by reader role in [INDEX.md](INDEX.md), and the Chinese
> body in [DETAIL.zh.md](DETAIL.zh.md).

In one line: a **username and password door** in front of the DSH Web panel — nothing is reachable before
someone signs in, and after that sessions, workspaces and model API keys are separated per signed-in user.

Use it when you expose the panel to a LAN or the public internet and want a front authentication layer that
also keeps different users from seeing each other's sessions.

## What changes

| Where | After installing |
| --- | --- |
| Opening the panel | The login page comes first; signing in returns you to the page you wanted (`?next=` only accepts in-site paths) |
| Unauthenticated APIs | Page requests 302 to the login page; `/api`, `/plugins`, `/hmr` and asset-like paths answer 401 |
| Unauthenticated live channels | WebSocket and mux handshakes are refused — the connection never opens |
| Startup not finished | Everything except `/auth/*` is 503; nothing is let through and checked later |
| Settings → **User management** | A new page with two tabs: **User management** (administrators only) and **My account** |
| Settings → **Models** | Ordinary users get a panel for **their own** provider / model / API key; administrators keep the host's deployment-level model page |
| Settings → **Plugin manager** | Read-only for ordinary users: the list is visible, install / uninstall / enable / disable are still refused by the server |
| Sessions and workspaces | Owned at creation; lists, searches and live events are filtered by owner |

**There is no self-registration and no invite code** (retired in 0.0.3): new accounts come from an
administrator, and a forgotten password can only be reset by one.

## First start

When the user table is empty (a brand-new install), the panel creates the **bootstrap administrator `root`**
(role `admin`) with a 16-character random password and writes that password in **plaintext** to two places:
the panel's stdout log, and `auth-bootstrap.txt` in the state directory
(the state directory is `DSH_AUTH_DATA_DIR`, or the panel process's working directory when unset).

That plaintext file is deleted automatically **only after any user changes their password** — an
administrator resetting somebody else's password does not trigger it. So close it out in four steps:

1. Sign in as `root` and change the password in **My account** right away.
2. Confirm `auth-bootstrap.txt` is gone (delete it by hand if it is not).
3. Do not let the web server serve that directory statically.
4. Treat that start-up log as sensitive.

Early versions bootstrapped an account named `admin`; since 0.0.5 it is `root`. Existing deployments are
renamed automatically on first start, and the stable uid does not change, so the ciphertext of a private model
configuration never has to be recomputed.

## Ways to sign in

| Method | How it works | Notes |
| --- | --- | --- |
| Username + password | The only primary path | 8–128 characters, at least two of: upper case, lower case, digits, symbols |
| + TOTP code | When a token is bound and two-factor is on, the password step is followed by a 6-digit code (30-second window) | A correct password without the code **does not issue a session** |
| + Passkey | When two-factor is on and only passkeys are bound, a passkey assertion follows the password step | Carried by a one-time ticket (5 minutes, single use, bound to the username and source IP) |
| Passkey only | Press **Sign in with a passkey** on the login page — no username needed (discoverable credentials) | Works with device fingerprint / face / PIN, security keys, and phone QR handoff |

- **Remember account** on the login page stores only the username in browser localStorage — never the password.
- **Rate limiting**: 5 consecutive failures from one source IP lock sign-in for 30 seconds
  (`DSH_AUTH_MAX_FAILS` / `DSH_AUTH_LOCK_MS`). Only the socket address counts unless you set
  `DSH_AUTH_TRUST_PROXY=1`, which you need behind a reverse proxy — otherwise everyone looks like the proxy.
- **Sessions** last 30 days and are renewed on use; expired entries are swept every 5 minutes. The cookie is
  `HttpOnly` + `SameSite=Strict`, and also `Secure` over HTTPS (or when a *trusted* proxy reports
  `X-Forwarded-Proto: https`).
- **Anti-lockout**: with two-factor on, the last remaining factor cannot be deleted. If a record is corrupted
  externally into "two-factor on with no factor at all", sign-in repairs the record to two-factor off and
  writes one audit entry instead of locking the account out.
- **Changing your password** immediately invalidates that account's *other* browser sessions and
  automatically re-wraps your private model keys under the new one.

## Hard address requirements for passkeys

The browser, not this plugin, decides these:

- A **secure context** is required — a domain over HTTPS, or `localhost`.
- **IP literals do not work**: in `http://10.0.0.5:3080` the browser refuses to register or use a passkey.
  For a loopback address, open `http://localhost:<port>` instead — the login page states exactly that.
- Plain HTTP on a non-loopback domain is the same problem; terminate TLS in front of it.
- Behind a reverse proxy or across several domains, set `DSH_AUTH_RP_ID` / `DSH_AUTH_ORIGIN`. The RP ID must
  equal the host being visited or be a registrable suffix of it; a mismatch tells you to check `DSH_AUTH_RP_ID`.

Other sign-in methods (password + TOTP) are unaffected.

## How far the isolation reaches

- **Sessions and workspaces** are stamped in this plugin's ownership table at creation. Ordinary users list,
  search, open, answer and approve only their own. Ownership is a server-side record — **client-supplied
  fields are never trusted**.
- **Pre-existing data**: sessions and workspaces created before the plugin was installed default to the
  bootstrap account `root`, so they are invisible to ordinary users. To show one to somebody else, reassign
  its owner or keep using `root`.
- **Live events**: session-scoped events are delivered by owner. Global registry events — command changes,
  credential-reference updates, model-adapter updates, settings-document updates — are **not shown to
  ordinary users**, because they carry no ownership evidence.
- **Approvals and questions**: answering requires proof of owning the session or agent, and an approval result
  travels back only to the login it belongs to; another signed-in browser cannot answer it even with the right
  event id.
- **The host stays single-user**: DSH's principal model is machine-level, and this plugin arbitrates and
  projects above the transport. True multi-tenant isolation waits for a per-user principal upstream
  (see the residual risk in [SECURITY.md](SECURITY.md)).

## Your own models and API key

The **Models** page for an ordinary user manages a configuration that belongs to that user alone:

- **The key is never sent back**: reads return metadata plus a last-4-character hint; there is no second path
  to the ciphertext's plaintext.
- **Locked means unreadable**: the key is encrypted with a password-derived key that lives only in the memory
  of the current sign-in. Unlocking happens on the page; while locked, even the server cannot open it and
  never falls back to someone else's configuration.
- **One host route per configuration**: model calls use your route, and the model catalog and switchable
  models are pruned to your own configurations.
- **No configuration = an explicit block**: nothing silently falls back to the deployment-level credentials
  and spends someone else's quota.
- **Balance** is queried server-side: a 60-second cache and at least 5 seconds between two queries per user,
  and only the numbers come back.
- **After an administrator resets your password, your private key is unrecoverable** (the old key can no
  longer be derived) and has to be entered again.
- The old "administrator shares a model with a user" capability was retired in 0.0.4; those records are
  cleaned up on first start.

## Where data lives, and what an uninstall keeps

| What | Where |
| --- | --- |
| User records (password hash, TOTP secret, passkey public keys) | Host credential records `auth/<username>` |
| Session and workspace ownership table | `auth/ownership` |
| Deleted usernames (kept to prevent reuse) | `auth/retired-users` |
| Per-user model configuration and uid map | `auth/profile-uids`, `auth/profile-kdf-<uid>`, `auth/profile-private-<uid>`, `auth/profile-default-<uid>` |
| Active sessions | `auth-sessions.json` — the **SHA-256 hash** of each token, never the token itself |
| Audit trail | `auth-audit.jsonl` (appended: denied attempts plus successful administrative operations) |
| Bootstrap password in plaintext | `auth-bootstrap.txt` (removed after a password change) |
| Start-up trace | `auth-init.log` |
| Browser sign-in | Cookie `auth_<short hash of DSH_HOME>` (unique per instance) |

State files live in `DSH_AUTH_DATA_DIR`, or the panel process's working directory when that is unset.

**Uninstall does not delete data.** Removing the plugin closes the gate and the settings pages; everything in
the table above stays, including leftovers from the earlier name (`webauth/*` records and `webauth-*` files).
Wiping it is a manual job — item by item in [OPERATIONS.md](OPERATIONS.md) §3.

## Install and remove

1. From npm (what a released build is for): `dsh plugin --profile <name> add @jie2gg/dsh-plugin-auth`. The
   published copy ships a built `lib/`, so no build step. Measured on 0.1.1: that command also writes the
   package into the profile's `bundles`, so there is no extra row to enable.
2. From the local directory (what you want while hacking): first `pnpm install && pnpm run build` there
   (`lib/` is not committed), then on the DSH **plugins** page press **Add plugin** with the absolute path of
   that directory and enable the row, or run `dsh plugin --profile <name> add .` there.
3. **Restart the panel once**: bundle layers apply at startup, so nothing looks different until you do.
4. Remove: delete it on the plugins page (or `dsh plugin --profile <name> remove @jie2gg/dsh-plugin-auth`),
   then restart again. The gate, settings pages and client module disappear; account data is kept.

**Upgrading from the earlier name `webauth` takes two steps**: in 2026-12 this plugin was renamed from
WebAuth (package `@jie2gg/dsh-plugin-webauth`, row id `webauth`) to auth. Remove the old package name first,
then install the new directory and restart — the bundle row id changed too, so the old row does not disappear
by itself and leaving it in place stacks two login doors. Data arrives through a one-time migration on first
start (details in [OPERATIONS.md](OPERATIONS.md) §5); only the browser has to act again, because the old
cookie is ignored and one sign-in is enough.

## Operations switches (environment variables)

| Variable | Default | Effect |
| --- | --- | --- |
| `DSH_AUTH_DATA_DIR` | Panel process working directory | Separate directory for state files; once set, it never falls back to the working directory |
| `DSH_AUTH_MAX_FAILS` | `5` | Consecutive failures per source IP before a lockout |
| `DSH_AUTH_LOCK_MS` | `30000` | Lockout duration in milliseconds |
| `DSH_AUTH_TRUST_PROXY` | Off | Only when `1` are `X-Forwarded-For` / `X-Forwarded-Proto` used for the source address and for HTTPS detection |
| `DSH_AUTH_RP_ID` | Derived from the visited host | Passkey relying-party id |
| `DSH_AUTH_ORIGIN` | Derived from the visited origin | Expected origin (public HTTPS endpoint behind a proxy) |
| `DSH_AUTH_RP_NAME` | `DeepSeek Harness` | Application name shown when registering a passkey (max 64 characters) |
| `DSH_AUTH_MUX_PROXY=0` | Proxy on | Troubleshooting fallback: mux is no longer proxied, **which re-exposes the cross-user leak**; use it to localize a problem, not as a setting |
| `DSH_AUTH_DEBUG_STREAM=1` | Off | Log frames the mux proxy drops to stderr (ids included — treat as sensitive) |

## Questions

- **Nothing changed after installing** → restart the panel; bundle layers apply at startup.
- **The panel still asks for a login after disabling or removing the plugin** → restart as well, and check
  whether a row from the earlier name `@jie2gg/dsh-plugin-webauth` is still installed.
- **Two instances kick each other out** → they should not: the cookie name carries a short hash of
  `DSH_HOME`, so instances differ. Conversely, **changing `DSH_HOME` means a new instance** and a fresh sign-in.
- **The passkey button does nothing, or the page tells you to change address** → the current address is not a
  secure context; see the address requirements above.
- **Lost the TOTP device** → an administrator can remove that user's token in **User management** without a
  code; if that leaves exactly one factor, two-factor turns itself off rather than locking the account.
- **Lost every passkey device** → ask an administrator for **Clear passkeys**, sign in with the password and
  enroll again.
- **The Models page looks different for me than for the administrator** → by design: ordinary users see only
  their own configuration, administrators keep the host's deployment-level page.
- **Want to know who touched an account and when** → read `auth-audit.jsonl`.

## Interface preview

The login page (desktop, 1280×860): the brand row and the title "Sign in", three fields each with an inline
icon, a visibility toggle in the password field, and a separate **Sign in with a passkey** entry; the
background is a faint dot-matrix whale animation in the host's own style.

![Login page: username, password, optional code, plus a passkey entry](../assets/screenshot-login.png)

On a narrow screen (390×844) the card fills the available width and nothing overflows sideways:

![Login page on mobile: card fills the width, three fields with icons, no horizontal overflow](../assets/screenshot-login-mobile.png)

Settings → **User management**, the **User management** tab: the create-user form (username / initial
password / role / display name, with a generate-password button) and the user list; the ⋯ menu on each row
holds reset password, switch role and delete user, and both deletion and a role change ask for confirmation.

![User management tab: create-user form and user list](../assets/screenshot-users.png)

The **My account** tab: basic information (username and role read-only, display name editable) and account
security (change password collapsed by default; two-factor and passkeys each with a current-status badge).
This tab is open to every signed-in user; ordinary users land here and see nothing else.

![My account tab: basic information and account security](../assets/screenshot-account.png)

## Limits and known edges

- The host principal is machine-level: cross-user separation is done by this plugin's policy and projection
  layers, not by native multi-tenancy in DSH.
- Per-frame ownership filtering on the live channel only applies while mux is proxied by this plugin; during
  the `DSH_AUTH_MUX_PROXY=0` troubleshooting fallback it is skipped.
- The endpoints an ordinary user may reach are a **per-endpoint registered allowlist**, and anything new in the
  host is denied by default (fail-closed). Opening one more endpoint is a deployment decision made through
  `uiAuth.registerPolicy()`; the full list is in [SECURITY.md](SECURITY.md) §6.
- This plugin does not offer self-registration, password recovery, per-user resource quotas or custom roles
  (only `admin` and `user`).

## Provenance and license

Apache-2.0 (full text in the repository root `LICENSE`). The feature set is a port of
[0QwQ0/dsh-ui-auth](https://github.com/0QwQ0/dsh-ui-auth) v0.7.2 (**MIT**), with the transport rewritten
against the DSH 0.2.3 host seams. The whale on the login page, together with its animation parameters, is
ported verbatim from `ui-brand-official`'s PixelWhale in the DSH maintained by DeepSeek (**MIT**). Those parts
keep their own licenses: this repository's Apache-2.0 neither changes nor supersedes them. Per-item
attribution is in [../README.md](../README.md), section 「许可证与致谢」.
