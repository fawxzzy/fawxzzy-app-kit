# 2026-12-30 App menu, fonts, scroll lock (preview branch)

- WHAT: new subpath `menu` (`createAppMenu` + `menu.css`), `layout.holdScrollLock()` + the `data-fx-scroll-lock` rule, new `fonts/fonts.css` with vendored Geist variable woff2 files (geist@1.10.0, OFL). Build copies .woff2/.txt beside the css; pack-check and consumer-smoke cover the new paths. Tests `test/menu.test.ts` (18).
- WHY: Zac 2026-12-30: Finance did not reuse the other apps' patterns (the drop-down main menu); shared code, not copies. The kit names Geist but nothing loaded it.
- Rule: the menu is framework-free; apps render markup and React wrappers stay per app.
- Not verified: real-device check; Safari `inert` support below iOS 15.5 (the outside-tap handler still blocks taps).

- Menu panel is solid (no alpha background, no backdrop-filter): in WebKit page text ghosted through the 0.97 panel. Guarded in test/menu.test.ts.
