import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { initLayout, isStandaloneDisplay } from "../src/layout/index.js";
import type { LayoutRuntime } from "../src/layout/index.js";

type Listener = () => void;

function createRuntime(
  options: { standalone?: boolean; displayModeStandalone?: boolean; visualViewport?: boolean; observer?: boolean } = {},
) {
  const properties = new Map<string, string>();
  const attributes = new Map<string, string>();
  const windowListeners = new Map<string, Set<Listener>>();
  const viewportListeners = new Map<string, Set<Listener>>();
  const track = (map: Map<string, Set<Listener>>, type: string, listener: Listener) => {
    map.set(type, (map.get(type) ?? new Set()).add(listener));
  };
  const untrack = (map: Map<string, Set<Listener>>, type: string, listener: Listener) => {
    map.get(type)?.delete(listener);
  };
  const viewport = {
    height: 700.4,
    offsetTop: 0,
    addEventListener: (type: "resize" | "scroll", listener: Listener) => track(viewportListeners, type, listener),
    removeEventListener: (type: "resize" | "scroll", listener: Listener) => untrack(viewportListeners, type, listener),
  };
  const observers: Array<{ callback: Listener; observe: ReturnType<typeof vi.fn>; disconnect: ReturnType<typeof vi.fn> }> = [];
  class FakeObserver {
    observe = vi.fn();
    disconnect = vi.fn();
    constructor(readonly callback: Listener) {
      observers.push(this);
    }
  }
  const runtime: LayoutRuntime = {
    root: {
      setAttribute: (name: string, value: string) => {
        attributes.set(name, value);
      },
      style: {
        setProperty: (name: string, value: string) => {
          properties.set(name, value);
        },
      } as unknown as CSSStyleDeclaration,
    },
    window: {
      navigator: { standalone: options.standalone },
      matchMedia: (query: string) => ({ matches: Boolean(options.displayModeStandalone) && query === "(display-mode: standalone)" }),
      visualViewport: options.visualViewport === false ? null : viewport,
      addEventListener: (type, listener) => track(windowListeners, type, listener),
      removeEventListener: (type, listener) => untrack(windowListeners, type, listener),
    },
    ResizeObserver: options.observer === false ? undefined : (FakeObserver as unknown as LayoutRuntime["ResizeObserver"]),
  };
  return {
    runtime,
    properties,
    attributes,
    viewport,
    observers,
    fire: (map: "window" | "viewport", type: string) =>
      (map === "window" ? windowListeners : viewportListeners).get(type)?.forEach((listener) => listener()),
    count: (map: "window" | "viewport", type: string) => (map === "window" ? windowListeners : viewportListeners).get(type)?.size ?? 0,
  };
}

function createDock(height: number) {
  let current = height;
  const dock = { getBoundingClientRect: () => ({ height: current }) } as unknown as HTMLElement;
  return { dock, setHeight: (value: number) => (current = value) };
}

describe("isStandaloneDisplay", () => {
  it("detects iOS navigator.standalone", () => {
    expect(isStandaloneDisplay({ navigator: { standalone: true } })).toBe(true);
  });

  it("detects the display-mode media query", () => {
    expect(isStandaloneDisplay(createRuntime({ displayModeStandalone: true }).runtime.window)).toBe(true);
  });

  it("is false in a normal browser tab", () => {
    expect(isStandaloneDisplay(createRuntime().runtime.window)).toBe(false);
    expect(isStandaloneDisplay({ navigator: {} })).toBe(false);
  });

  it("is false when matchMedia throws", () => {
    const win = {
      navigator: {},
      matchMedia: () => {
        throw new Error("unsupported");
      },
    };
    expect(isStandaloneDisplay(win)).toBe(false);
  });
});

describe("initLayout", () => {
  it("marks the display mode on the root", () => {
    const standalone = createRuntime({ standalone: true });
    initLayout({ runtime: standalone.runtime });
    expect(standalone.attributes.get("data-display-mode")).toBe("standalone");

    const browser = createRuntime();
    initLayout({ runtime: browser.runtime });
    expect(browser.attributes.get("data-display-mode")).toBe("browser");
  });

  it("publishes the dock height rounded up and observes the dock", () => {
    const env = createRuntime();
    const { dock, setHeight } = createDock(83.2);
    initLayout({ runtime: env.runtime, dock });
    expect(env.properties.get("--fx-dock-measured-h")).toBe("84px");
    expect(env.observers).toHaveLength(1);
    expect(env.observers[0]?.observe).toHaveBeenCalledWith(dock);

    setHeight(90);
    env.observers[0]?.callback();
    expect(env.properties.get("--fx-dock-measured-h")).toBe("90px");
  });

  it("does not publish a zero dock height (hidden dock keeps the CSS fallback)", () => {
    const env = createRuntime();
    initLayout({ runtime: env.runtime, dock: createDock(0).dock });
    expect(env.properties.has("--fx-dock-measured-h")).toBe(false);
  });

  it("publishes nothing about the dock without one", () => {
    const env = createRuntime();
    initLayout({ runtime: env.runtime });
    expect(env.properties.has("--fx-dock-measured-h")).toBe(false);
    expect(env.observers).toHaveLength(0);
  });

  it("works without ResizeObserver", () => {
    const env = createRuntime({ observer: false });
    const cleanup = initLayout({ runtime: env.runtime, dock: createDock(60).dock });
    expect(env.properties.get("--fx-dock-measured-h")).toBe("60px");
    expect(() => cleanup()).not.toThrow();
  });

  it("publishes the visual viewport offset and height and keeps them in sync", () => {
    const env = createRuntime();
    initLayout({ runtime: env.runtime });
    expect(env.properties.get("--fx-vv-top")).toBe("0px");
    expect(env.properties.get("--fx-vv-height")).toBe("700px");

    env.viewport.offsetTop = 120.6;
    env.viewport.height = 420;
    env.fire("viewport", "resize");
    expect(env.properties.get("--fx-vv-top")).toBe("121px");
    expect(env.properties.get("--fx-vv-height")).toBe("420px");

    env.viewport.offsetTop = -5;
    env.fire("viewport", "scroll");
    expect(env.properties.get("--fx-vv-top")).toBe("0px");
  });

  it("skips viewport variables when visualViewport is unavailable", () => {
    const env = createRuntime({ visualViewport: false });
    initLayout({ runtime: env.runtime });
    expect(env.properties.has("--fx-vv-top")).toBe(false);
    expect(env.properties.has("--fx-vv-height")).toBe(false);
  });

  it("re-syncs everything on window resize and orientation change", () => {
    const env = createRuntime();
    const { dock, setHeight } = createDock(60);
    initLayout({ runtime: env.runtime, dock });
    setHeight(72);
    env.fire("window", "orientationchange");
    expect(env.properties.get("--fx-dock-measured-h")).toBe("72px");
    setHeight(80);
    env.fire("window", "resize");
    expect(env.properties.get("--fx-dock-measured-h")).toBe("80px");
  });

  it("removes every listener and disconnects the observer on cleanup", () => {
    const env = createRuntime();
    const cleanup = initLayout({ runtime: env.runtime, dock: createDock(60).dock });
    expect(env.count("window", "resize")).toBe(1);
    expect(env.count("window", "orientationchange")).toBe(1);
    expect(env.count("viewport", "resize")).toBe(1);
    expect(env.count("viewport", "scroll")).toBe(1);

    cleanup();

    expect(env.count("window", "resize")).toBe(0);
    expect(env.count("window", "orientationchange")).toBe(0);
    expect(env.count("viewport", "resize")).toBe(0);
    expect(env.count("viewport", "scroll")).toBe(0);
    expect(env.observers[0]?.disconnect).toHaveBeenCalledTimes(1);
  });

  it("runs against the real jsdom window by default", () => {
    const cleanup = initLayout();
    expect(document.documentElement.getAttribute("data-display-mode")).toBe("browser");
    cleanup();
  });
});

describe("layout.css", () => {
  const css = readFileSync(resolve(process.cwd(), "src/layout/layout.css"), "utf8");

  it("exposes the four safe-area insets as variables", () => {
    for (const side of ["top", "right", "bottom", "left"]) {
      expect(css).toContain(`--fx-safe-${side}: env(safe-area-inset-${side}, 0px);`);
    }
  });

  it("sizes the shell with dvh and never with innerHeight-style units alone", () => {
    expect(css).toContain("--fx-app-height: 100dvh;");
    expect(css).toMatch(/\.fx-app\s*\{[^}]*height: var\(--fx-app-height\);/);
    expect(css).not.toContain("--fx-vv-height)");
  });

  it("pads the dock by the bottom inset and paints a canvas background to the edge", () => {
    expect(css).toMatch(/\.fx-dock\s*\{[^}]*padding: 0 var\(--fx-screen-gutter\) var\(--fx-safe-bottom\);/);
    expect(css).toMatch(/\.fx-dock\s*\{[^}]*min-height: calc\(var\(--fx-dock-h\) \+ var\(--fx-safe-bottom\)\);/);
    expect(css).toMatch(/html,\s*body\s*\{[^}]*background: rgb\(var\(--fx-canvas/);
  });

  it("draws light-mode placeholders in the design's subtle ink at full opacity (explicit light and system light)", () => {
    expect(css).toMatch(/:root\[data-fx-design\]\[data-theme="light"\] ::placeholder \{[^}]*color: rgb\(var\(--fx-subtle\)\);[^}]*opacity: 1;/);
    expect(css).toMatch(
      /@media \(prefers-color-scheme: light\) \{\s*:root\[data-fx-design\]:not\(\[data-theme\]\) ::placeholder \{[^}]*color: rgb\(var\(--fx-subtle\)\);[^}]*opacity: 1;/,
    );
    // Dark mode keeps the browser default (no unscoped placeholder rule).
    expect(css).not.toMatch(/(^|\n)::placeholder/);
  });

  it("offsets floating UI by the measured dock height", () => {
    expect(css).toMatch(/\.fx-above-dock\s*\{[^}]*bottom: var\(--fx-dock-measured-h\);/);
    expect(css).toContain("--fx-dock-measured-h: calc(var(--fx-dock-h) + var(--fx-safe-bottom));");
  });
});
