# @jie2gg/dsh-plugin-session-manager

Session management for DeepSeek Harness: a **Sessions** page in Settings (search,
workspace/archive filters, multi-select, bulk archive & delete), a **Delete
session** action in the session-list menu with a confirmation dialog, and an
archive-glyph swap on the Settings navigation entry. Full 8-language copy;
every color follows the active theme's `--dsw-*` tokens.

This is a faithful port of the `dsh-cool-session` plugin by CoolTea, rebuilt as a
standalone package in the Jie2GG plugin repo: its workspace-only UI and icon
libraries are **vendored into the plugin**, so the bundle carries no
`@dsh-cool/*` runtime dependency, and it is compiled against the running DSH
primitives.

## Architecture — two halves, one wire contract

```
src/
  shared/contract.ts     Failure codes + the Delete/DeleteMany payload shapes (both halves)
  host/
    index.ts             name / inject: ['webServer'] / apply
    routes.ts            two POST routes on ctx.webServer (same-origin only, never reject)
    deletion.ts          the real work: stop → retire → remove the header-verified dir
    refusal.ts           coded-refusal shaping
  client/
    index.ts             inject: ['slots', 'locale']; registers settings.section,
                         the sidebar menu row, contextMenus footer action, shell.overlay dialog
    settings-section.tsx the Sessions page (reads useSessions / useWorkspaces stores directly)
    session-menu.tsx     delete row + the frame-wide confirmation (DSH Modal)
    archive.ts           archive/restore through the client Workspace controller
    api.ts               fetch wrapper to the host delete routes (batch + single fallback)
    reason.ts            turns a coded refusal into a localized sentence
    nav-icon.ts          replaces the Settings gear with the archive glyph (MutationObserver)
    styles.ts            the package stylesheet (inserted once, owned by the loader id)
    locales[.ts]/        NS dictionaries in en/zh/ja/es/fr/de/ru/pt
    lib/                 vendored: styles-inject.ts, icons.tsx (IconBase + glyphs)
```

- **Host** exposes no session *list* — DSH already holds it. Only **deletion** needs
  a route, because the browser half has no `ctx.remote` namespace for an out-of-tree
  bundle and DSH exposes no delete command. Paths are derived and verified on disk
  (never trusted from the request), and the operation is fail-closed: it stops the
  session's work, retires the live entry, then `rm -r` the exactly-one-level-down
  artifact directory. A session that will not stop is not deleted.
- **Client** archives through the shell's Workspace controller and lists through its
  Session/Workspace stores, so the page shares the sidebar's rows and running states
  instead of maintaining a second catalog.
- **Deletion flow** is stop-then-delete: `sessionActivity` waterfall → cancel agent /
  dispose scope / `workspaceRegistry.stopSessionActivity` (or a `workspace/session-stop`
  parallel) → re-check → retire → remove. Partial failures return the remaining ids.

## Build

Each commit builds `lib/` from `src/`; nothing is hand-shipped.

```bash
pnpm install         # esbuild + typescript + @deepseek-ai/{cordis,dsh-client-ui-primitives} + react types
pnpm run build       # esbuild → lib/index.js (ESM host) + lib/client.js (CJS client)
pnpm run check       # tsc --noEmit against the running primitives
```

`scripts/build.mjs`:

- **Client** is one CJS file wrapped in `window.__ModuleLoader__.load({ id:
  '@jie2gg/dsh-plugin-session-manager', factory: (require) => { … return module.exports } })`,
  matching how DSH evaluates browser bundles. `react`, `react/jsx-runtime`,
  `react-dom` and `@deepseek-ai/dsh-client-ui-primitives` stay `require` calls (the
  platform module table answers them, see `packages/client/web/src/platform.ts`); a
  `.js`→`.ts` resolver lets the NodeNext-style relative imports bundle.
- The loader **id must equal the package name**, and the stylesheet's ownership tag
  (`data-plugin`) carries the same id, so an unrelated plugin reload never removes
  this sheet.
- **Host** is ordinary Node ESM; only `node:*` stays external.
- A post-build self-check asserts both contracts (wrapper shape, externalized
  primitives, no leftover `@dsh-cool/*`, delete routes present).

## Compatibility

- Built and typechecked against **DSH 0.2.3-alpha.3**
  (`@deepseek-ai/dsh-client-ui-primitives@0.2.3-alpha.3`,
  `@deepseek-ai/cordis@4.2.0-alpha.2`, React 19 types). `engines.dsh: ">=0.2.3-alpha.3 <0.3.0"`.
- The source targeted DSH 0.2.2-rc.3; every host/client API it relies on
  (`webServer.register`, `sessionPersistence.locate/list`, `sessions`/`agents`
  stores, `workspaceRegistry`, `sessionQuery.traceSession`, `contextMenus.register`
  `{id,target,order,observe,resolve}`, `slots.inject/register`, `locale.register/bind`)
  was verified present on 0.2.3-alpha.3. The host reads capabilities per request with
  defensive `typeof` guards, so a composition missing one capability answers a clear
  coded refusal rather than failing.

## Limitations

- Deletes top-level sessions and their subagent sessions; a subagent is not listed
  on its own (delete its parent).
- The Settings navigation glyph is patched by matching the rendered label, because
  the shell's CSS-module class hashes rotate between releases.
- The browser bundle reloads with the page while the host half lives until process
  restart; `api.ts` falls back to the single route if a freshly-updated page meets an
  older host without the batch route (surfaced as `error.host-stale`).

## Provenance & license

Ported from `dsh-cool-session` (MIT, © CoolTea); this package is Apache-2.0.
The vendored `lib/styles-inject.ts` and `lib/icons.tsx` derive from that project's
`@dsh-cool/ui` / `@dsh-cool/icons` (MIT).
