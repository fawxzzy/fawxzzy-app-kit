# Sources: which app behaviour each module mirrors

Each module reproduces behaviour that already ships in a Fawxzzy app, written fresh as framework-free TypeScript. No source file was copied; where a rule came from an app, the app's file is named so a maintainer can compare behaviour. Paths are relative to the owning repo.

| Module | Mirrors | What was taken (behaviour) | Left behind |
| --- | --- | --- | --- |
| `auth` | Mazer `src/legacy-runtime/legacyAccountPortal.ts`, `legacyAuth.ts`, `legacyOAuthRefresh.ts` | OAuth 2.1 code + PKCE S256 against the Supabase `/auth/v1/oauth/*` endpoints; random verifier and state; single-use pending record in sessionStorage with a 5 minute life; URL scrubbed of `code`/`state`/`error` before the exchange; fragment leaks and duplicate parameters rejected; return path limited to same-origin paths; token response bounded to 16 KiB and `application/json`; access token bound to issuer, client id, role, audience, user id, session id and expiry; refresh 60 seconds before expiry, single flight, Web Lock across tabs; revoked refresh token clears the session while network errors keep it; portal links (`account`, `reset-password`, `privacy`, `terms`) with `app` and `returnTo`. | Mazer game state, cloud-save sync, its retry queue, UI strings and the legacy global runtime. |
| `theme` | FawxzzyWeb `src/styles/foundations/tokens-and-reset.css`; Mazer `src/theme/tokens.css` | Colour model (canvas, panel, card, stroke, text, muted, accent sage, status colours as RGB triplets); dark default with light override and system fallback; spacing, radius, stroke, motion and touch-target scales; safe-area variables. Prefix changed to `--fx-`. | Per-app brand colours, Mazer game palettes, the Web reset rules. |
| `layout` | Fitness `src/app/globals.css` (safe-area and standalone bleed) and `src/components/layout/` (header, content, bottom dock); the iOS standalone bottom safe-area fix (home-screen black gap) | `100dvh` shell instead of `100vh`/`innerHeight`; `viewport-fit=cover` safe-area insets; canvas-coloured `html`/`body` so no gap shows under the home indicator; dock padded by the bottom inset so its own background reaches the edge; dock height measured with a ResizeObserver instead of guessed; `visualViewport` read for the keyboard only, never to size the shell. | Fitness page chrome, ambient backdrop, route-specific actions. |
| `install` | Fitness `src/components/install/usePWAInstallPrompt.ts` (plus the iOS gates beside it); Mazer `src/boot/installSurface.ts`, `installGate.ts` | `beforeinstallprompt` captured and replayed from an app button; `appinstalled`; standalone via `navigator.standalone` or `display-mode: standalone`; iPadOS detected as a touch Mac; iOS in-app browser list (TikTok, Instagram, Facebook, ...) where installing is impossible; persistent dismissal of the iOS hint. | The React hook and gate components, "earned prompt" timing and copy, route gating. Apps decide when to show a prompt; the kit only reports state. |
| `push` | Written new. No existing Fitness or Mazer push client code was found to mirror. | Standard Web Push client flow: capability check (iOS requires an installed app), VAPID key conversion, `pushManager.subscribe({ userVisibleOnly: true })`, reuse of an existing subscription, serialisation of `endpoint` + `p256dh` + `auth`. | Everything server side and the service worker `push` handler. |

## Dropped on purpose

- Any dependency on React, Vite, Next or supabase-js. The auth client speaks the token endpoint with `fetch`; apps hand `getAccessToken` to supabase-js.
- Per-app copy, branding and analytics.
- Storing tokens anywhere but `localStorage` under `fawxzzy.<appId>.auth.v1` (the same trade-off the apps make today). Sessions never cross origins; each app origin has its own storage and its own OAuth client.

## Not verified against production

The claims binding assumes the shared project issues tokens carrying `client_id` and `session_id` with `iss = <supabaseUrl>/auth/v1`, as Mazer's checks expect. No live exchange against account.fawxzzy.com was run for this release; the unit tests use a faked token endpoint.
