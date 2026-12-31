/**
 * Visual designs: a second axis next to the light/dark mode. `data-theme` on <html> stays the mode; a design is
 * `data-fx-design="<name>"` on <html>, styled by `@fawxzzy/app-kit/themes/<name>.css`. No attribute = the default
 * look (tokens.css defaults). A design file sets only --fx-* tokens; app-specific selectors belong to the app.
 */

/**
 * The design files shipped in src/themes/ (one `<name>.css` each). i42 preview: only the picked design (vault, with
 * paper's colour rules) ships; the four i39 alternatives were dropped from this branch.
 */
export const DESIGN_NAMES = ["vault"] as const;
export type DesignName = (typeof DESIGN_NAMES)[number];

export const DESIGN_ATTRIBUTE = "data-fx-design";

export const isDesignName = (value: unknown): value is DesignName =>
  typeof value === "string" && (DESIGN_NAMES as readonly string[]).includes(value);

/**
 * The structural contract: every design file declares each of these (names without the leading `--fx-`), and
 * tokens.css / layout.css / menu.css give each a default that is today's look. Colour tokens are separate and
 * optional per design (a design that sets none keeps the app's palette).
 */
export const STRUCTURAL_TOKENS = [
  // Radius per surface
  "shape-card",
  "shape-control",
  "shape-sheet",
  "shape-chip",
  "shape-menu",
  "shape-menu-item",
  "shape-marker",
  // Density
  "row-h",
  "row-pad-y",
  "row-pad-x",
  "row-gap",
  "card-pad",
  "section-gap",
  "header-h",
  "screen-gutter",
  "bar-h",
  "tone-bar",
  // Elevation
  "elev-card",
  "elev-raised",
  "elev-sheet",
  "elev-menu",
  "elev-sunken",
  // Card surface, dividers, scrims
  "card-border",
  "card-bg",
  "card-blur",
  "divider",
  "scrim-sheet",
  "scrim-menu",
  // Type
  "font-sans",
  "font-mono",
  "font-display",
  "font-numeric",
  "text-3xs",
  "text-2xs",
  "text-xs",
  "text-sm",
  "text-base",
  "text-lg",
  "text-xl",
  "text-2xl",
  "text-3xl",
  "text-4xl",
  "leading-tight",
  "leading-normal",
  "weight-regular",
  "weight-medium",
  "weight-bold",
  "numeric",
  "case-heading",
  "case-caption",
  "tracking-heading",
  "tracking-caption",
  "title-size",
  "number-size",
  // Icons
  "icon-size",
  "icon-size-sm",
  "icon-stroke",
  // Motion
  "motion-instant",
  "motion-press",
  "motion-panel",
  "motion-emphasis",
  "ease-standard",
  "ease-out",
  "ease-fade",
  "press-scale",
  "press-filter",
  "sheet-rise",
  "menu-rise",
  // Menu current row and icon chip (defaults in menu.css)
  "menu-current-bg",
  "menu-current-ink",
  "menu-current-icon-bg",
  "menu-icon-chip-bg",
  "menu-icon-chip-radius",
  "menu-icon-chip-size",
] as const;

export interface DesignRuntime {
  root: Pick<HTMLElement, "setAttribute" | "removeAttribute">;
}

/** Sets (or, for null, removes) data-fx-design on the root element. Throws on a name that has no design file. */
export function applyDesign(name: DesignName | null, runtime?: DesignRuntime): DesignName | null {
  if (name !== null && !isDesignName(name)) throw new TypeError(`Unknown design: ${String(name)}`);
  const root = runtime?.root ?? (typeof document === "undefined" ? null : document.documentElement);
  if (!root) throw new Error("applyDesign needs a DOM; pass a runtime when rendering outside the browser");
  if (name === null) root.removeAttribute(DESIGN_ATTRIBUTE);
  else root.setAttribute(DESIGN_ATTRIBUTE, name);
  return name;
}
