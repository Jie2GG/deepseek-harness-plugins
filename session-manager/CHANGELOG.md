# Changelog

All notable changes to `@jie2gg/dsh-plugin-session-manager` are documented here.
This project follows the repository's [three-segment version
semantics](../CONTRIBUTING.md#版本号三段语义): `major` = breaking, `minor` =
user-approved, `patch` = agent iteration.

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
