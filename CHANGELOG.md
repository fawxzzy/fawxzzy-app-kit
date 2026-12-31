# Changelog

## 0.2.0 - 2026-12-31

Breaking (minor bump while 0.x): `DESIGN_NAMES` is now `["vault"]`; the four earlier design overlays (ledger, paper, mono, bold) are removed. Vault (warm graphite dark default, Paper daylight light mode) is the one design.

- `theme`: `design.ts` design switch, structural `--fx-*` tokens, Vault theme (`themes/vault.css`) with static OFL fonts (Archivo, IBM Plex Mono, Manrope); 7 new structural tokens (`--fx-elev-sunken`, `--fx-menu-current-bg/-ink/-icon-bg`, `--fx-menu-icon-chip-bg/-radius/-size`) with pinned-default tests. Contrast is measured and recorded in the vault.css header.
- `menu`: header sits above the scrim while the menu is open, so the hamburger/X and quick buttons are not dimmed.
- Includes everything below (the header drop-down menu and Geist fonts).

## Previously unreleased (preview branch preview/i36-app-menu)

- `@fawxzzy/app-kit/menu` and `menu/menu.css`: header drop-down main menu (`createAppMenu`): hamburger to X, 216px panel, 44px icon rows, outside tap / Escape / pick close, focus return, arrow keys, Tab containment, content frozen behind (inert + scroll lock), quick icon buttons while open, reduced motion.
- `layout`: `holdScrollLock()` (reference-counted `html[data-fx-scroll-lock]`) for sheets, menus and dialogs.
- `fonts/fonts.css`: self-hosted Geist + Geist Mono variable fonts (OFL 1.1).

## 0.1.0 - 2026-12-29

First release.

- `@fawxzzy/app-kit/auth`: OAuth 2.1 + PKCE client for account.fawxzzy.com (`createAccountClient`: `signIn`, `handleRedirect`, `getSession`, `getAccessToken`, `onChange`, `signOut`, `getPortalUrl`), PKCE helpers, `AccountAuthError`.
- `@fawxzzy/app-kit/theme` and `theme/tokens.css`: `--fx-*` design tokens, dark default, light and system modes, `applyTheme`, `initTheme`, `getStoredTheme`, `resolveTheme`.
- `@fawxzzy/app-kit/layout` and `layout/layout.css`: app shell with safe-area variables and the iOS standalone bottom fix, `initLayout`.
- `@fawxzzy/app-kit/install`: `createInstallController` (beforeinstallprompt capture, iOS hint, in-app browser and standalone detection).
- `@fawxzzy/app-kit/push`: Web Push client helpers (`getPushSupport`, `subscribe`, `unsubscribe`, VAPID key conversion).
- Tooling: vitest + jsdom tests, `pack:check`, `consumer:smoke` (installs the packed tarball into a throwaway project), Playbook v0.90.0 bridge, CI.
