# Changelog

## 0.1.0 - 2026-12-29

First release.

- `@fawxzzy/app-kit/auth`: OAuth 2.1 + PKCE client for account.fawxzzy.com (`createAccountClient`: `signIn`, `handleRedirect`, `getSession`, `getAccessToken`, `onChange`, `signOut`, `getPortalUrl`), PKCE helpers, `AccountAuthError`.
- `@fawxzzy/app-kit/theme` and `theme/tokens.css`: `--fx-*` design tokens, dark default, light and system modes, `applyTheme`, `initTheme`, `getStoredTheme`, `resolveTheme`.
- `@fawxzzy/app-kit/layout` and `layout/layout.css`: app shell with safe-area variables and the iOS standalone bottom fix, `initLayout`.
- `@fawxzzy/app-kit/install`: `createInstallController` (beforeinstallprompt capture, iOS hint, in-app browser and standalone detection).
- `@fawxzzy/app-kit/push`: Web Push client helpers (`getPushSupport`, `subscribe`, `unsubscribe`, VAPID key conversion).
- Tooling: vitest + jsdom tests, `pack:check`, `consumer:smoke` (installs the packed tarball into a throwaway project), Playbook v0.90.0 bridge, CI.
