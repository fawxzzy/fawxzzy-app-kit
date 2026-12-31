# i42 vault kit: paper colour, menu tokens, header above the scrim (2026-12-30, preview branch, local only)

- Rule: a design that needs a new surface (sunken wells, menu icon chips, a current-row look) gets a STRUCTURAL token in
  `src/theme/design.ts` with a today's-look default in tokens.css/menu.css and a pinned-default test, never an app
  overlay rule against kit classes and never a design-prefixed token the theme test cannot know.
- Added tokens: `--fx-elev-sunken` (default `none`), `--fx-menu-current-bg`, `--fx-menu-current-ink`,
  `--fx-menu-current-icon-bg`, `--fx-menu-icon-chip-bg`, `--fx-menu-icon-chip-radius`, `--fx-menu-icon-chip-size`
  (defaults reproduce the old literals; `test/themes.test.ts` pins them and checks menu.css reads only the tokens).
- Failure mode fixed: `.fx-header` (layout.css, z-index 2) is a stacking context, so the open-menu scrim (z 40) dimmed
  the quick "+" and the X in every design. menu.css now lifts the header to `calc(var(--fx-menu-z) + 2)` while
  `data-fx-menu="open"`.
- Vault theme recoloured with paper's rules (warm graphite and paper-white ink in dark, paper's daylight palette in
  light; lime is a fill or an LED, never text; gold is the coin and the hero rim only). Palette and placement rules are
  in the theme header. The other four i39 designs are dropped from this preview branch (`DESIGN_NAMES = ["vault"]`).
