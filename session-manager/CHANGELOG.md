# Changelog

All notable changes to `@jie2gg/dsh-plugin-session-manager` are documented here.
Versions follow [SemVer](https://semver.org/) and mark a formal delivery, per the
repository's [version rules](../CONTRIBUTING.md#版本管理): routine agent work does not
bump `version`, it accumulates under `Unreleased` below until a user-authorized release.

## [Unreleased]

- **Changed**: the documentation was re-checked against reality instead of against its own history. The
  interface preview is now introduced as what it actually is — a capture from the original author's environment
  that arrived with the 0.0.1 port, whose shell labels have since drifted (the picture says 「内置插件」, the
  current line says 「插件管理」 / **Plugins**), so only the part this plugin draws may be read as current, and
  the way to refresh the picture is spelled out. The Settings navigation position, the persistence and workspace
  contracts and the authentication boundary of the delete routes were checked against a running
  DSH 0.2.3-alpha.3 instance (the plugin row mounts active, `session-manager.sessions` sits between Models and
  Plugins, an anonymous request to the route answers 401), and the on-disk layout example was taken from that
  instance's own directory. Provenance this repository never recorded — the upstream repository URL, the version
  the port was cut from, and a license copy for the two vendored files — is now stated as unverified rather than
  implied, along with the icon still lacking the repository's accessibility attributes.
- **Changed**: the plugin's documentation was rewritten and completed — the user-facing detail pages
  (English + Chinese), the developer README, and a new AI-only `CODEMAP.md`. The Settings page is now named by
  the label it actually draws (会话管理 / **Sessions**); the delete behavior is described the way the code
  performs it (the subagent tree is walked at every level rather than one generation, every directory is
  verified before any work is stopped, and sessions forked from a session are not dragged along); what an
  uninstall leaves behind is stated explicitly — this plugin owns no storage, credentials or cache, so removing
  it only takes the routes and the interface away, while sessions you deleted do not come back; a table of every
  refusal the surfaces can show, and the interface preview image, were added; and the stale-Host case is
  described accurately — a missing batch route falls back to single deletions silently, only a 405 on the single
  route prompts a DSH restart. The Chinese Settings description carries the same label correction.
- **Removed**: `package.json` no longer declares `dsh.compatibility` (the `dsh` range and
  `profiles: ["web"]`). DSH evaluates compatibility from `engines.dsh` alone, so that field
  was never read — it just repeated the same range and risked being mistaken for an
  official contract. The supported range is unchanged: `engines.dsh` stays
  `>=0.2.3-alpha.3 <0.3.0`. The README's environment and layout notes were updated to match.

## 0.0.1

Initial port of CoolTea's `dsh-cool-session` into a standalone package in this
repository.

- Ported both halves verbatim in behavior: the host's same-origin delete routes
  (`/session-manager/api/delete`, `/session-manager/api/delete-many`) with the
  fail-closed stop → retire → remove sequence, and the client's Sessions Settings
  page, session-menu delete row + confirmation, archive via the Workspace
  controller, and the archive-glyph nav patch.
- Vendored the plugin's shared UI/icon dependencies into `src/client/lib`
  (`insertPluginStyles` + `UI_CSS`, and the archive/chevron-down/trash glyphs), so
  the bundle carries no `@dsh-cool/*` runtime dependency. Shell controls
  (`Button`/`Modal`/`Menu`/`MenuItemButton`/`Input`/`MenuEntry`) are required
  directly from `@deepseek-ai/dsh-client-ui-primitives`.
- Renamed every internal identifier to `session-manager` (host module id, route
  base, locale namespace `sessionManager`, slot/action ids, effect labels, logger
  tag) so it can coexist with the original; the loader id and stylesheet ownership
  tag carry the package name `@jie2gg/dsh-plugin-session-manager`.
- Rebuilt the toolchain on this repo's convention: `esbuild` produces `lib/index.js`
  (Node ESM) and `lib/client.js` (browser CJS wrapped in `__ModuleLoader__.load`)
  with `react`/`react-dom`/`react/jsx-runtime`/primitives kept external, plus a
  contract self-check; `tsc --noEmit` typechecks against DSH 0.2.3-alpha.3.
- Added repository metadata: `package.json` (exports/`engines.dsh`/`dsh.client`),
  `cordis.patch.yml`, `icon.svg`, `locale/{en,zh}.json`,
  `docs/DETAIL.md` + `docs/DETAIL.zh.md`, README, and the archived session
  screenshot under `assets/`.
