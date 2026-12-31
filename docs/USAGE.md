# Using @fawxzzy/app-kit

Framework-free TypeScript, ESM only, no runtime dependencies. Works with Vite, React, Next or plain scripts.

## Install

```sh
npm i github:fawxzzy/fawxzzy-app-kit#v0.2.0
```

The package builds `dist/` in its `prepare` script when installed from git, so the consumer needs Node 22 and a working `npm`. Pin the tag; do not track `main`.

Subpaths: `auth`, `theme`, `layout`, `menu`, `install`, `push`, plus four stylesheets (`theme/tokens.css`, `layout/layout.css`, `menu/menu.css`, `fonts/fonts.css`). Nothing else is importable.

## Page setup

```html
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover" />
```

`viewport-fit=cover` is required for the iOS safe-area variables to be non-zero.

```ts
import "@fawxzzy/app-kit/theme/tokens.css";
import "@fawxzzy/app-kit/layout/layout.css";
```

Import the tokens first. layout.css reads the `--fx-*` colour tokens and has fallbacks if they are missing.

## auth (account.fawxzzy.com sign-in)

OAuth 2.1 authorization code + PKCE (S256) against the shared Supabase project. Register the app as an OAuth client first (clientId, exact redirect URI).

```ts
import { createAccountClient } from "@fawxzzy/app-kit/auth";

export const account = createAccountClient({
  appId: "finance",                       // names the storage keys: fawxzzy.finance.auth.v1
  clientId: import.meta.env.VITE_OAUTH_CLIENT_ID,
  redirectUri: "https://finance.fawxzzy.com/",
  supabaseUrl: import.meta.env.VITE_SUPABASE_URL,
});

// On boot, once, before rendering routes:
const result = await account.handleRedirect();
if (result.status === "signed-in") history.replaceState(null, "", result.returnPath);
if (result.status === "failed") showNotice(result.category); // state_mismatch, exchange_failed, ...

// Buttons:
await account.signIn("/budget");          // returnPath must be a same-origin path, else "/"
await account.signOut();                  // local only: clears the session and any pending sign-in
location.href = account.getPortalUrl();   // account settings in the portal

// React to changes (this tab, other tabs, refresh, sign-out):
const off = account.onChange((session) => setUser(session?.user ?? null));
```

Use with supabase-js, which calls `accessToken` before each request:

```ts
import { createClient } from "@supabase/supabase-js";
const supabase = createClient(url, anonKey, { accessToken: account.getAccessToken });
```

`getAccessToken()` refreshes within 60 seconds of expiry, shares one request between concurrent callers, and takes a Web Lock so several tabs do not race the rotating refresh token. A refresh token the server rejects (any 4xx except 408, 409 and 429) signs the user out; network errors, timeouts, 408/409/429 and 5xx keep the session.

Rules the client enforces: the URL is scrubbed of `code`/`state`/`error` before the exchange; the pending record is single use and expires after 5 minutes; tokens are accepted only when issuer, client id, role, audience, subject, session id and expiry match. The JWT is decoded, not signature-verified: your backend (Supabase RLS) is the verifier.

Exports: `createAccountClient`, `normalizeReturnPath`, `DEFAULT_PORTAL_ORIGIN`, `createPkcePair`, `challengeFromVerifier`, `base64UrlEncode`, `AccountAuthError`, and the types `AccountClient`, `AccountClientOptions`, `AccountRuntime`, `AccountSession`, `AccountUser`, `AccountAuthErrorCategory`, `HandleRedirectResult`, `PkcePair`.

## theme

```ts
import { initTheme, applyTheme } from "@fawxzzy/app-kit/theme";

initTheme();                 // as early as possible: applies the stored choice
applyTheme("light");         // 'light' | 'dark' | 'system', persisted under fawxzzy.theme
```

`dark` and `light` set `data-theme` on `<html>`; `system` removes it and tokens.css follows `prefers-color-scheme`. Dark is the default. Colours are RGB triplets: `background: rgb(var(--fx-canvas))`, `color: rgb(var(--fx-text) / 0.6)`.

To avoid a flash, run `initTheme()` in an inline script in `<head>` or before the first render.

Exports: `applyTheme`, `getStoredTheme`, `initTheme`, `resolveTheme`, `isThemeMode`, `DEFAULT_THEME_STORAGE_KEY`, types `ThemeMode`, `ResolvedTheme`, `ThemeRuntime`.

### Designs (structural looks, separate from light/dark)

A design changes shape, density, elevation, type, icons and motion, not only colour. It is one file per design, `@fawxzzy/app-kit/themes/<name>.css` (names in `DESIGN_NAMES`; the i42 preview ships only vault), selected by `data-fx-design="<name>"` on `<html>`; `data-theme` keeps meaning light/dark. Each file overrides the structural tokens listed in `STRUCTURAL_TOKENS` (defaults in tokens.css are today's look) and may set colour tokens per mode. Apps style surfaces with the tokens (`border-radius: var(--fx-shape-card)`, `box-shadow: var(--fx-elev-card)`), never with per-design CSS copied into the app. Load a design file only while it is picked (dynamic `import()`), then call `applyDesign(name)`; `applyDesign(null)` returns to the default look. Fonts for a design are self-hosted OFL woff2 under `themes/fonts/<name>/`, declared in that design's file.

## layout

```html
<div class="fx-app">
  <header class="fx-header">...</header>
  <main class="fx-content">...</main>
  <nav class="fx-dock">...</nav>
</div>
```

```ts
import { initLayout } from "@fawxzzy/app-kit/layout";

const stop = initLayout({ dock: document.querySelector<HTMLElement>(".fx-dock") });
```

`initLayout` sets `data-display-mode="standalone|browser"` on `<html>`, publishes the dock's measured height as `--fx-dock-measured-h`, and the visual viewport as `--fx-vv-top` / `--fx-vv-height`. The shell is sized with `100dvh`, never `100vh`, `innerHeight` or `visualViewport.height` (it under-reports in iOS standalone and shows a gap under the home indicator). Floating UI that must sit above the dock uses `.fx-above-dock`; pages without a dock can add `.fx-safe-bleed`.

Exports: `initLayout`, `isStandaloneDisplay`, `holdScrollLock`, types `InitLayoutOptions`, `LayoutRuntime`.

`holdScrollLock()` freezes `.fx-content` behind an overlay (sheet, menu, dialog): it sets `html[data-fx-scroll-lock]` while at least one hold is active and returns the release function. Reference-counted, so a sheet opened over the menu releases cleanly.

## menu (header drop-down main menu)

DOM port of Mazer's header drop-down (hamburger turns into X, 216px panel of 44px icon rows under it) and of Fitness's removed `AppNav`. The app renders the markup; the controller adds behaviour.

```ts
import "@fawxzzy/app-kit/menu/menu.css";
import { createAppMenu } from "@fawxzzy/app-kit/menu";

const menu = createAppMenu({
  toggle,                 // <button class="fx-menu-toggle"><span class="fx-menu-bars"><span></span><span></span><span></span></span></button>
  panel,                  // <nav class="fx-menu-panel"> with <a class="fx-menu-item"> rows (+ <hr class="fx-menu-sep"> above Settings)
  freeze: [content, dock],// made inert while open
  inside: [quick],        // .fx-menu-quick icon buttons shown left of the X while open
});
```

The `.fx-menu-quick` slot is always laid out and only turns visible while the menu is open, so opening the menu never moves or narrows the title. A closed header therefore keeps the quick buttons' width free; an app that needs the full title width puts the action in the panel as a row instead.

Behaviour: toggle click opens/closes (`aria-expanded`, `aria-controls`, `data-state`), outside tap / Escape / a row pick / the X close it, Escape and the X return focus to the toggle, the current row (`aria-current="page"`) or the first row gets focus on open, ArrowUp/ArrowDown/Home/End move between rows, Tab stays inside, the content behind is frozen (`inert` + `holdScrollLock`). The panel is placed from the toggle's measured rect (`--fx-menu-top`, `--fx-menu-right`). An outside tap only closes the menu: it never reaches the content behind. Optional `.fx-menu-scrim` dims the page. Reduced motion turns the animation off.

Exports: `createAppMenu`, `MENU_ITEM_SELECTOR`, `MENU_GAP_PX`, `MENU_EDGE_PX`, types `AppMenuOptions`, `AppMenuController`.

## fonts

```ts
import "@fawxzzy/app-kit/fonts/fonts.css";
```

Self-hosts Geist and Geist Mono (variable woff2, weights 100-900, `font-display: swap`; geist@1.10.0, SIL OFL 1.1, `fonts/OFL.txt`), the families `--fx-font-sans` / `--fx-font-mono` name first. Without this import those names fall back to the system font. Next.js apps can keep `next/font`.

## install

```ts
import { createInstallController } from "@fawxzzy/app-kit/install";

const install = createInstallController();
install.subscribe((state) => render(state));
// state: { platform, standalone, installed, canPrompt, showIosHint, iosInAppBrowser }
button.onclick = () => install.prompt();          // Chromium: replays the captured beforeinstallprompt
hintClose.onclick = () => install.dismissIosHint(); // iOS: persistent "do not show again"
```

`showIosHint` means "show the Share > Add to Home Screen instructions" (iOS Safari, not installed, not dismissed). `iosInAppBrowser` means the user must open the page in Safari first. Call `install.destroy()` on teardown.

Exports: `createInstallController`, `detectPlatform`, `isStandalone`, `isIosInAppBrowser`, `DEFAULT_INSTALL_STORAGE_KEY`, types `InstallController`, `InstallState`, `InstallPlatform`, `InstallPromptOutcome`, `InstallControllerOptions`, `InstallWindowLike`, `InstallNavigatorLike`, `BeforeInstallPromptEventLike`.

## push (client side only)

```ts
import { getPushSupport, subscribe, unsubscribe } from "@fawxzzy/app-kit/push";

const support = getPushSupport(); // 'supported' | 'unsupported' | 'ios-needs-install'
const registration = await navigator.serviceWorker.ready;
const subscription = await subscribe(registration, VAPID_PUBLIC_KEY); // from a user gesture
await saveToServer(subscription);                                     // { endpoint, expirationTime, keys: { p256dh, auth } }
const endpoint = await unsubscribe(registration);                     // endpoint to delete server side, or null
```

The kit never talks to your server and never sends pushes; sending, storage and the service worker `push` handler stay in the app. `subscribe` reuses an existing browser subscription (it does not compare its key with the VAPID key you pass: if you rotate the key, call `unsubscribe` first). A `PushError` carries `code`: `unsupported`, `permission-denied`, `invalid-subscription`, `invalid-key`.

Exports: `getPushSupport`, `isPushSupported`, `urlBase64ToUint8Array`, `subscribe`, `unsubscribe`, `PushError`, types `PushSupport`, `PushEnvironment`, `WebPushSubscription`.

## Testing against the kit

Every browser dependency is injectable: `createAccountClient({ runtime })`, `applyTheme(mode, key, runtime)`, `initLayout({ runtime })`, `createInstallController({ window })`, `subscribe(registration, key, env)`. The kit's own tests use fakes for `fetch`, storage, location, history and Web Locks; copy that approach rather than mocking module internals.

## Upgrading

Tag-pinned. Read `CHANGELOG.md`; breaking changes bump the minor while the version is 0.x.
