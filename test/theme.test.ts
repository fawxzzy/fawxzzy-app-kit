import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it, vi } from "vitest";
import {
  applyTheme,
  DEFAULT_THEME_STORAGE_KEY,
  getStoredTheme,
  initTheme,
  isThemeMode,
  resolveTheme,
} from "../src/theme/index.js";
import type { ThemeRuntime } from "../src/theme/index.js";
import { MemoryStorage } from "./helpers/storage.js";

function createRuntime(prefersLight = false, storage: ThemeRuntime["storage"] = new MemoryStorage()) {
  const attributes = new Map<string, string>();
  const root = {
    setAttribute: vi.fn((name: string, value: string) => {
      attributes.set(name, value);
    }),
    removeAttribute: vi.fn((name: string) => {
      attributes.delete(name);
    }),
  };
  const runtime: ThemeRuntime = {
    root,
    storage,
    matchMedia: (query: string) => ({ matches: prefersLight && query === "(prefers-color-scheme: light)" }),
  };
  return { runtime, attributes, root };
}

describe("applyTheme", () => {
  it("sets data-theme and persists an explicit dark choice", () => {
    const { runtime, attributes } = createRuntime(true);
    expect(applyTheme("dark", undefined, runtime)).toBe("dark");
    expect(attributes.get("data-theme")).toBe("dark");
    expect(runtime.storage?.getItem(DEFAULT_THEME_STORAGE_KEY)).toBe("dark");
  });

  it("sets data-theme and persists an explicit light choice", () => {
    const { runtime, attributes } = createRuntime(false);
    expect(applyTheme("light", undefined, runtime)).toBe("light");
    expect(attributes.get("data-theme")).toBe("light");
    expect(runtime.storage?.getItem(DEFAULT_THEME_STORAGE_KEY)).toBe("light");
  });

  it("removes data-theme and the stored value for system, resolving by the OS setting", () => {
    const light = createRuntime(true);
    applyTheme("dark", undefined, light.runtime);
    expect(applyTheme("system", undefined, light.runtime)).toBe("light");
    expect(light.attributes.has("data-theme")).toBe(false);
    expect(light.runtime.storage?.getItem(DEFAULT_THEME_STORAGE_KEY)).toBeNull();

    const dark = createRuntime(false);
    expect(applyTheme("system", undefined, dark.runtime)).toBe("dark");
  });

  it("uses a custom storage key", () => {
    const { runtime } = createRuntime();
    applyTheme("light", "app.theme", runtime);
    expect(runtime.storage?.getItem("app.theme")).toBe("light");
    expect(runtime.storage?.getItem(DEFAULT_THEME_STORAGE_KEY)).toBeNull();
  });

  it("still applies the theme when storage throws", () => {
    const storage = new MemoryStorage();
    vi.spyOn(storage, "setItem").mockImplementation(() => {
      throw new Error("private mode");
    });
    const { runtime, attributes } = createRuntime(false, storage);
    expect(applyTheme("light", undefined, runtime)).toBe("light");
    expect(attributes.get("data-theme")).toBe("light");
  });

  it("works without storage", () => {
    const { runtime, attributes } = createRuntime(false, null);
    expect(applyTheme("dark", undefined, runtime)).toBe("dark");
    expect(attributes.get("data-theme")).toBe("dark");
  });

  it("rejects an unknown mode and leaves the root untouched", () => {
    const { runtime, root } = createRuntime();
    expect(() => applyTheme("sepia" as never, undefined, runtime)).toThrow(TypeError);
    expect(root.setAttribute).not.toHaveBeenCalled();
    expect(root.removeAttribute).not.toHaveBeenCalled();
  });

  it("applies to the real document element in jsdom", () => {
    expect(applyTheme("light")).toBe("light");
    expect(document.documentElement.getAttribute("data-theme")).toBe("light");
    expect(window.localStorage.getItem(DEFAULT_THEME_STORAGE_KEY)).toBe("light");
    applyTheme("system");
    expect(document.documentElement.hasAttribute("data-theme")).toBe(false);
    expect(window.localStorage.getItem(DEFAULT_THEME_STORAGE_KEY)).toBeNull();
  });
});

describe("resolveTheme and getStoredTheme", () => {
  it("returns explicit modes unchanged", () => {
    const { runtime } = createRuntime(true);
    expect(resolveTheme("dark", runtime)).toBe("dark");
    expect(resolveTheme("light", createRuntime(false).runtime)).toBe("light");
  });

  it("falls back to dark for system when matchMedia is missing", () => {
    expect(resolveTheme("system", { matchMedia: null })).toBe("dark");
  });

  it("reads a stored mode and ignores unknown or throwing storage", () => {
    const { runtime } = createRuntime();
    runtime.storage?.setItem(DEFAULT_THEME_STORAGE_KEY, "light");
    expect(getStoredTheme(undefined, runtime)).toBe("light");
    runtime.storage?.setItem(DEFAULT_THEME_STORAGE_KEY, "neon");
    expect(getStoredTheme(undefined, runtime)).toBe("system");
    const throwing = {
      storage: {
        getItem: () => {
          throw new Error("denied");
        },
        setItem: () => undefined,
        removeItem: () => undefined,
      },
    };
    expect(getStoredTheme(undefined, throwing)).toBe("system");
  });

  it("validates modes", () => {
    expect(["system", "light", "dark"].every(isThemeMode)).toBe(true);
    expect(isThemeMode("auto")).toBe(false);
    expect(isThemeMode(undefined)).toBe(false);
  });
});

describe("initTheme", () => {
  it("applies the stored choice and returns it", () => {
    const { runtime, attributes } = createRuntime(false);
    runtime.storage?.setItem(DEFAULT_THEME_STORAGE_KEY, "light");
    expect(initTheme(undefined, runtime)).toBe("light");
    expect(attributes.get("data-theme")).toBe("light");
  });

  it("defaults to system when nothing is stored", () => {
    const { runtime, attributes } = createRuntime(true);
    expect(initTheme(undefined, runtime)).toBe("system");
    expect(attributes.has("data-theme")).toBe(false);
  });
});

describe("tokens.css", () => {
  const css = readFileSync(resolve(process.cwd(), "src/theme/tokens.css"), "utf8");
  const colourTokens = [
    "canvas",
    "canvas-deep",
    "panel",
    "panel-strong",
    "card",
    "stroke",
    "text",
    "muted",
    "subtle",
    "accent",
    "accent-strong",
    "on-accent",
    "glow",
    "success",
    "warning",
    "danger",
    "info",
  ];

  function block(selector: string): string {
    const start = css.indexOf(selector);
    expect(start, `missing ${selector}`).toBeGreaterThanOrEqual(0);
    const open = css.indexOf("{", start);
    const close = css.indexOf("}", open);
    return css.slice(open + 1, close);
  }

  function declared(source: string, name: string): string | null {
    return new RegExp(`--fx-${name}:\\s*([^;]+);`).exec(source)?.[1]?.trim() ?? null;
  }

  it("defines every colour token as an RGB triplet in dark (the default) and light", () => {
    const dark = block(":root {");
    const light = block(':root[data-theme="light"]');
    for (const name of colourTokens) {
      expect(declared(dark, name), `dark --fx-${name}`).toMatch(/^\d{1,3} \d{1,3} \d{1,3}$/);
      expect(declared(light, name), `light --fx-${name}`).toMatch(/^\d{1,3} \d{1,3} \d{1,3}$/);
    }
    expect(dark).toContain("color-scheme: dark");
    expect(light).toContain("color-scheme: light");
  });

  it("differs between dark and light for the surfaces and text", () => {
    const dark = block(":root {");
    const light = block(':root[data-theme="light"]');
    for (const name of ["canvas", "panel", "text", "accent"]) {
      expect(declared(light, name)).not.toBe(declared(dark, name));
    }
  });

  it("follows the system setting only when no data-theme attribute is set, with the same light values", () => {
    const media = block("@media (prefers-color-scheme: light)");
    expect(css).toContain(":root:not([data-theme])");
    const light = block(':root[data-theme="light"]');
    for (const name of colourTokens) {
      expect(declared(media, name), `system light --fx-${name}`).toBe(declared(light, name));
    }
  });

  it("publishes spacing, radius, motion and touch-target tokens", () => {
    const dark = block(":root {");
    expect(declared(dark, "space-4")).toBe("16px");
    expect(declared(dark, "radius-control")).toBe("8px");
    expect(declared(dark, "motion-press")).toBe("140ms");
    expect(declared(dark, "touch-target-min")).toBe("44px");
  });
});
