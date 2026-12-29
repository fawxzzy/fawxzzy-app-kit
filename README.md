# Fawxzzy App Kit

Shared pieces for Fawxzzy apps: account sign-in through account.fawxzzy.com, theme tokens, layout, install and web push helpers. Apps import this package; they never copy its code.

Framework-free TypeScript, ESM, no runtime dependencies. Current version: 0.1.0.

| Import | What it gives you |
| --- | --- |
| `@fawxzzy/app-kit/auth` | OAuth 2.1 + PKCE account client: sign in, handle redirect, refreshing access token, sign out |
| `@fawxzzy/app-kit/theme` | `applyTheme` / `initTheme` (dark, light, system) |
| `@fawxzzy/app-kit/theme/tokens.css` | `--fx-*` colour, spacing, radius, motion tokens |
| `@fawxzzy/app-kit/layout` | `initLayout`: display mode, dock height and viewport variables |
| `@fawxzzy/app-kit/layout/layout.css` | App shell, safe-area variables, iOS standalone bottom fix |
| `@fawxzzy/app-kit/install` | Install prompt controller (Chromium prompt, iOS hint, in-app browser detection) |
| `@fawxzzy/app-kit/push` | Web Push client helpers: support check, subscribe, unsubscribe |

```sh
npm i github:fawxzzy/fawxzzy-app-kit#v0.1.0
```

- How to use each subpath: [docs/USAGE.md](docs/USAGE.md)
- Which app behaviour each module mirrors: [docs/SOURCES.md](docs/SOURCES.md)
- Release history: [CHANGELOG.md](CHANGELOG.md)

## Develop

Node 22.

```sh
npm ci
npm run check          # typecheck, test, build, pack:check, consumer:smoke
npm run verify         # Playbook verify (downloads the pinned Playbook v0.90.0 runtime)
```

`npm run consumer:smoke` packs the tarball, installs it into a throwaway project and imports and type-checks every subpath, so what a consumer receives is what CI proved. Changes under `src/**`, `scripts/**` or `test/**` need a note in `docs/playbook-notes/`.
