import { readdirSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { applyDesign, DESIGN_ATTRIBUTE, DESIGN_NAMES, isDesignName, STRUCTURAL_TOKENS } from "../src/theme/index.js";

const read = (file: string) => readFileSync(resolve(process.cwd(), file), "utf8").replace(/\/\*[\s\S]*?\*\//g, "");
const KIT_CSS = ["src/theme/tokens.css", "src/layout/layout.css", "src/menu/menu.css"];
const COLOUR_TOKENS = ["canvas", "canvas-deep", "panel", "panel-strong", "card", "stroke", "text", "muted", "subtle", "accent", "accent-strong", "on-accent", "glow", "success", "warning", "danger", "info"];

/** Body of the first rule whose selector text starts exactly at `selector` (no nested braces in token files). */
function block(css: string, selector: string): string | null {
  const start = css.indexOf(selector);
  if (start < 0) return null;
  const open = css.indexOf("{", start);
  return css.slice(open + 1, css.indexOf("}", open));
}

function declarations(body: string): Map<string, string> {
  const out = new Map<string, string>();
  for (const match of body.matchAll(/--fx-([a-z0-9-]+):\s*([^;]+);/g)) out.set(match[1]!, match[2]!.replace(/\s+/g, " ").trim());
  return out;
}

/** Every --fx-* token the kit itself declares in a :root block (the names a design may set or read). */
function kitDefaults(): Map<string, string> {
  const out = new Map<string, string>();
  for (const file of KIT_CSS) {
    const body = block(read(file), ":root {");
    expect(body, `${file} :root block`).not.toBeNull();
    for (const [name, value] of declarations(body!)) if (!out.has(name)) out.set(name, value);
  }
  return out;
}

describe("structural token defaults (today's look)", () => {
  const defaults = kitDefaults();

  it("gives every contract token a default in tokens.css, layout.css or menu.css", () => {
    const missing = STRUCTURAL_TOKENS.filter((name) => !defaults.has(name));
    expect(missing).toEqual([]);
    expect(new Set(STRUCTURAL_TOKENS).size).toBe(STRUCTURAL_TOKENS.length);
  });

  it("keeps the values the hard-coded literals had, so nothing moves without a design", () => {
    const pinned: Record<string, string> = {
      "shape-card": "var(--fx-radius-panel)",
      "shape-control": "var(--fx-radius-control)",
      "shape-sheet": "var(--fx-radius-sheet)",
      "shape-chip": "var(--fx-radius-round)",
      "shape-menu": "10px",
      "shape-menu-item": "7px",
      "shape-marker": "3px",
      "row-h": "var(--fx-touch-target-preferred)",
      "row-pad-y": "var(--fx-space-2)",
      "row-pad-x": "var(--fx-space-3)",
      "row-gap": "var(--fx-space-2)",
      "card-pad": "var(--fx-space-3)",
      "section-gap": "var(--fx-space-5)",
      "header-h": "56px",
      "screen-gutter": "16px",
      "bar-h": "6px",
      "tone-bar": "4px",
      "elev-card": "none",
      "elev-raised": "none",
      "elev-sheet": "none",
      "elev-menu": "var(--fx-shadow-raised), 0 0 0 1px rgb(var(--fx-accent) / 0.08), 0 0 24px rgb(var(--fx-glow) / 0.12)",
      "card-border": "var(--fx-stroke-hairline) solid rgb(var(--fx-stroke) / 0.6)",
      "card-bg": "rgb(var(--fx-card))",
      "card-blur": "none",
      divider: "var(--fx-stroke-hairline) solid rgb(var(--fx-stroke) / 0.6)",
      "scrim-sheet": "rgb(var(--fx-canvas-deep) / 0.6)",
      "scrim-menu": "rgb(var(--fx-canvas-deep) / 0.42)",
      "font-display": "var(--fx-font-sans)",
      "font-numeric": "var(--fx-font-sans)",
      "text-2xs": "0.625rem",
      "text-3xs": "0.5625rem",
      numeric: "tabular-nums",
      "case-heading": "uppercase",
      "case-caption": "uppercase",
      "tracking-heading": "0.06em",
      "tracking-caption": "0.04em",
      "title-size": "var(--fx-text-xl)",
      "number-size": "var(--fx-text-3xl)",
      "icon-size": "22px",
      "icon-size-sm": "20px",
      "icon-stroke": "2",
      "ease-standard": "ease",
      "ease-out": "cubic-bezier(0.22, 1, 0.36, 1)",
      "ease-fade": "ease-out",
      "press-scale": "0.97",
      "press-filter": "brightness(1.12)",
      "sheet-rise": "24px",
      "menu-rise": "10px",
      "menu-radius": "var(--fx-shape-menu, 10px)",
      "menu-font-size": "15px",
      "menu-border": "rgb(var(--fx-accent, 174 203 169) / 0.45)",
      "menu-ease": "var(--fx-ease-out, cubic-bezier(0.22, 1, 0.36, 1))",
      "elev-sunken": "none",
      "menu-current-bg": "rgb(var(--fx-accent, 174 203 169) / 0.13)",
      "menu-current-ink": "rgb(var(--fx-accent, 174 203 169))",
      "menu-current-icon-bg": "var(--fx-menu-icon-chip-bg)",
      "menu-icon-chip-bg": "transparent",
      "menu-icon-chip-radius": "0px",
      "menu-icon-chip-size": "var(--fx-icon-size-sm, 20px)",
    };
    for (const [name, value] of Object.entries(pinned)) expect(defaults.get(name), `--fx-${name}`).toBe(value);
  });
});

describe("design files (src/themes/<name>.css)", () => {
  const known = new Set([...kitDefaults().keys(), ...COLOUR_TOKENS]);
  const files = readdirSync(resolve(process.cwd(), "src/themes")).filter((name) => name.endsWith(".css"));

  it("ships exactly one file per DESIGN_NAMES entry", () => {
    expect(files.map((name) => name.replace(/\.css$/, "")).sort()).toEqual([...DESIGN_NAMES].sort());
  });

  for (const name of DESIGN_NAMES) {
    describe(name, () => {
      const css = read(`src/themes/${name}.css`);
      const root = `:root[data-fx-design="${name}"]`;

      it("declares every structural token in its structure block", () => {
        const structure = declarations(block(css, `${root} {`) ?? "");
        expect(STRUCTURAL_TOKENS.filter((token) => !structure.has(token))).toEqual([]);
      });

      it("has a dark block, a light block and a system-light block", () => {
        const dark = block(css, `${root}[data-theme="dark"]`);
        const light = block(css, `${root}[data-theme="light"]`);
        const media = block(css, "@media (prefers-color-scheme: light)");
        expect(css).toMatch(new RegExp(`${root.replace(/[[\]"]/g, "\\$&")},\\s*${root.replace(/[[\]"]/g, "\\$&")}\\[data-theme="dark"\\]\\s*\\{`));
        expect(dark).toContain("color-scheme: dark");
        expect(light).toContain("color-scheme: light");
        expect(css).toContain(`${root}:not([data-theme])`);
        expect(css.slice(css.indexOf("@media (prefers-color-scheme: light)"))).toContain("color-scheme: light");
        expect(media).not.toBeNull();
        // System light must show the same palette as an explicit light choice.
        const lightTokens = declarations(light ?? "");
        const systemLight = declarations(block(css, `${root}:not([data-theme])`) ?? "");
        expect(Object.fromEntries(systemLight)).toEqual(Object.fromEntries(lightTokens));
      });

      it("declares and reads only tokens the kit knows", () => {
        const unknown = [...new Set([...css.matchAll(/--fx-([a-z0-9-]+)/g)].map((match) => match[1]!))].filter((token) => !known.has(token));
        expect(unknown).toEqual([]);
      });

      it("light subtle ink (captions, placeholders) meets WCAG AA 4.5:1 on every light surface", () => {
        const light = declarations(block(css, `${root}[data-theme="light"]`) ?? "");
        const rgb = (token: string) => (light.get(token) ?? "").split(" ").map(Number) as [number, number, number];
        const channel = (c: number) => ((c /= 255) <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
        const lum = ([r, g, b]: [number, number, number]) => 0.2126 * channel(r) + 0.7152 * channel(g) + 0.0722 * channel(b);
        const ratio = (a: [number, number, number], b: [number, number, number]) => {
          const [hi, lo] = [lum(a), lum(b)].sort((x, y) => y - x) as [number, number];
          return (hi + 0.05) / (lo + 0.05);
        };
        for (const surface of ["canvas", "canvas-deep", "panel", "panel-strong", "card"]) {
          expect(ratio(rgb("subtle"), rgb(surface)), `subtle on ${surface}`).toBeGreaterThanOrEqual(4.5);
        }
      });

      it("writes colour tokens as RGB triplets", () => {
        for (const [token, value] of declarations(css)) {
          if (COLOUR_TOKENS.includes(token)) expect(value, `--fx-${token}`).toMatch(/^\d{1,3} \d{1,3} \d{1,3}$/);
        }
      });

      it("only styles its own design selector and loads fonts from the kit, never a CDN", () => {
        // Every rule prelude after a "}" (or at the start) is a selector list, an @media or an @font-face.
        for (const match of css.matchAll(/(?:^|[{}])([^{}]+)\{/g)) {
          const prelude = match[1]!.trim();
          if (prelude === "@media (prefers-color-scheme: light)" || prelude === "@font-face") continue;
          for (const selector of prelude.split(",").map((part) => part.trim())) expect(selector.startsWith(root), selector).toBe(true);
        }
        for (const url of css.matchAll(/url\(\s*["']?([^"')]+)/g)) {
          expect(url[1], "font url").toMatch(new RegExp(`^\\./fonts/${name}/[^/]+\\.woff2$`));
        }
        expect(css).not.toMatch(/@import|https?:/);
      });
    });
  }
});

describe("menu.css design hooks", () => {
  const menu = read("src/menu/menu.css");
  const rule = (selector: string) => block(menu, `${selector} {`) ?? "";

  it("lifts the header above the scrim while the menu is open (quick + and the X are never dimmed)", () => {
    expect(rule(`:root[data-fx-menu="open"] .fx-header`)).toMatch(/z-index:\s*calc\(var\(--fx-menu-z\) \+ 2\)/);
    expect(rule(".fx-menu-scrim")).toMatch(/z-index:\s*var\(--fx-menu-z\)/);
  });

  it("draws the icon chip and the current row from tokens only", () => {
    const icon = rule(".fx-menu-icon");
    for (const token of ["menu-icon-chip-size", "menu-icon-chip-radius", "menu-icon-chip-bg"]) expect(icon).toContain(`var(--fx-${token})`);
    expect(icon).toMatch(/padding:\s*calc\(\(var\(--fx-menu-icon-chip-size\) - var\(--fx-icon-size-sm, 20px\)\) \/ 2\)/);
    const current = rule(`.fx-menu-item[aria-current="page"]`);
    expect(current).toContain("background: var(--fx-menu-current-bg)");
    expect(current).toContain("color: var(--fx-menu-current-ink)");
    expect(rule(`.fx-menu-item[aria-current="page"] .fx-menu-icon`)).toContain("background: var(--fx-menu-current-icon-bg)");
  });
});

describe("applyDesign", () => {
  it("sets and removes data-fx-design", () => {
    const root = { setAttribute: vi.fn(), removeAttribute: vi.fn() };
    expect(applyDesign("vault", { root })).toBe("vault");
    expect(root.setAttribute).toHaveBeenCalledWith(DESIGN_ATTRIBUTE, "vault");
    expect(applyDesign(null, { root })).toBeNull();
    expect(root.removeAttribute).toHaveBeenCalledWith("data-fx-design");
  });

  it("refuses a name with no design file", () => {
    const root = { setAttribute: vi.fn(), removeAttribute: vi.fn() };
    expect(() => applyDesign("neon" as never, { root })).toThrow(TypeError);
    expect(root.setAttribute).not.toHaveBeenCalled();
    expect(isDesignName("vault")).toBe(true);
    expect(isDesignName("theme")).toBe(false);
  });
});
