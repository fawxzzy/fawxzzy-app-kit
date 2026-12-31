import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { holdScrollLock } from "../src/layout/index.js";
import { createAppMenu, MENU_EDGE_PX, MENU_GAP_PX } from "../src/menu/index.js";
import type { AppMenuController } from "../src/menu/index.js";

function mount() {
  document.body.innerHTML = `
    <div class="fx-app">
      <header class="fx-header">
        <h1>Cycle</h1>
        <div class="fx-menu-quick" id="quick"><button id="add" type="button">Add</button></div>
        <button class="fx-menu-toggle" id="toggle" type="button"><span class="fx-menu-bars"></span></button>
      </header>
      <main class="fx-content" id="content"><button id="behind" type="button">Behind</button></main>
      <nav class="fx-dock" id="dock"></nav>
    </div>
    <nav class="fx-menu-panel" id="panel" aria-label="Main">
      <a class="fx-menu-item" href="#/" id="row-cycle">Cycle</a>
      <a class="fx-menu-item" href="#/bills" id="row-bills" aria-current="page">Bills</a>
      <hr class="fx-menu-sep" />
      <a class="fx-menu-item" href="#/settings" id="row-settings">Settings</a>
    </nav>`;
  const get = (id: string) => document.getElementById(id) as HTMLElement;
  const toggle = get("toggle");
  toggle.getBoundingClientRect = () => ({ bottom: 100, right: 370, top: 56, left: 326, width: 44, height: 44, x: 326, y: 56, toJSON: () => ({}) });
  return { get, toggle, panel: get("panel"), content: get("content"), dock: get("dock"), quick: get("quick") };
}

const key = (k: string, init: KeyboardEventInit = {}) =>
  document.dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true, ...init }));

describe("createAppMenu", () => {
  let menu: AppMenuController;
  let dom: ReturnType<typeof mount>;
  const changes: boolean[] = [];

  beforeEach(() => {
    changes.length = 0;
    dom = mount();
    menu = createAppMenu({
      toggle: dom.toggle,
      panel: dom.panel,
      freeze: [dom.content, dom.dock, null],
      inside: [dom.quick],
      onOpenChange: (open) => changes.push(open),
    });
  });

  afterEach(() => menu.destroy());

  it("starts closed with the ARIA wiring in place", () => {
    expect(dom.toggle.getAttribute("aria-expanded")).toBe("false");
    expect(dom.toggle.getAttribute("aria-controls")).toBe("panel");
    expect(dom.toggle.getAttribute("aria-label")).toBe("Open menu");
    expect(dom.panel.dataset.state).toBe("closed");
    expect(dom.panel.getAttribute("aria-hidden")).toBe("true");
    expect(document.documentElement.hasAttribute("data-fx-menu")).toBe(false);
  });

  it("toggle click opens: X state, panel placed under the toggle, current row focused, content frozen", () => {
    dom.toggle.click();
    expect(menu.isOpen()).toBe(true);
    expect(dom.toggle.dataset.state).toBe("open");
    expect(dom.toggle.getAttribute("aria-expanded")).toBe("true");
    expect(dom.toggle.getAttribute("aria-label")).toBe("Close menu");
    expect(dom.panel.dataset.state).toBe("open");
    expect(dom.panel.style.getPropertyValue("--fx-menu-top")).toBe(`${100 + MENU_GAP_PX}px`);
    expect(dom.panel.style.getPropertyValue("--fx-menu-right")).toBe(`${Math.max(MENU_EDGE_PX, window.innerWidth - 370)}px`);
    expect(document.activeElement?.id).toBe("row-bills");
    expect(document.documentElement.getAttribute("data-fx-menu")).toBe("open");
    expect(document.documentElement.hasAttribute("data-fx-scroll-lock")).toBe(true);
    expect(dom.content.hasAttribute("inert")).toBe(true);
    expect(dom.dock.hasAttribute("inert")).toBe(true);
    expect(changes).toEqual([true]);
  });

  it("the X closes and returns focus to the toggle; everything unfreezes", () => {
    dom.toggle.click();
    dom.toggle.click();
    expect(menu.isOpen()).toBe(false);
    expect(document.activeElement).toBe(dom.toggle);
    expect(document.documentElement.hasAttribute("data-fx-menu")).toBe(false);
    expect(document.documentElement.hasAttribute("data-fx-scroll-lock")).toBe(false);
    expect(dom.content.hasAttribute("inert")).toBe(false);
    expect(changes).toEqual([true, false]);
  });

  it("Escape closes and returns focus to the toggle", () => {
    menu.open();
    key("Escape");
    expect(menu.isOpen()).toBe(false);
    expect(document.activeElement).toBe(dom.toggle);
  });

  it("an outside tap closes without reaching the content behind", () => {
    menu.open();
    const behind = vi.fn();
    dom.get("behind").addEventListener("pointerdown", behind);
    const event = new Event("pointerdown", { bubbles: true, cancelable: true });
    dom.get("behind").dispatchEvent(event);
    expect(menu.isOpen()).toBe(false);
    expect(event.defaultPrevented).toBe(true);
    expect(behind).not.toHaveBeenCalled();
  });

  it("taps on the panel, the toggle or a quick button do not count as outside", () => {
    menu.open();
    for (const id of ["panel", "add"]) {
      dom.get(id).dispatchEvent(new Event("pointerdown", { bubbles: true, cancelable: true }));
      expect(menu.isOpen()).toBe(true);
    }
  });

  it("picking a row closes without pulling focus back to the toggle", () => {
    menu.open();
    dom.get("row-settings").click();
    expect(menu.isOpen()).toBe(false);
    expect(document.activeElement).not.toBe(dom.toggle);
  });

  it("clicking the separator or panel padding does nothing", () => {
    menu.open();
    (dom.panel.querySelector("hr") as HTMLElement).click();
    expect(menu.isOpen()).toBe(true);
  });

  it("ArrowDown / ArrowUp / Home / End move between rows and wrap", () => {
    menu.open();
    key("ArrowDown");
    expect(document.activeElement?.id).toBe("row-settings");
    key("ArrowDown");
    expect(document.activeElement?.id).toBe("row-cycle");
    key("ArrowUp");
    expect(document.activeElement?.id).toBe("row-settings");
    key("Home");
    expect(document.activeElement?.id).toBe("row-cycle");
    key("End");
    expect(document.activeElement?.id).toBe("row-settings");
  });

  it("Tab stays inside quick buttons + toggle + rows while open", () => {
    menu.open();
    dom.get("row-settings").focus();
    key("Tab");
    expect(document.activeElement?.id).toBe("add");
    key("Tab", { shiftKey: true });
    expect(document.activeElement?.id).toBe("row-settings");
  });

  it("destroy closes, unfreezes and removes every listener", () => {
    menu.open();
    menu.destroy();
    expect(dom.content.hasAttribute("inert")).toBe(false);
    expect(document.documentElement.hasAttribute("data-fx-scroll-lock")).toBe(false);
    dom.toggle.click();
    expect(menu.isOpen()).toBe(false);
  });
});

describe("holdScrollLock", () => {
  it("is reference counted and release is idempotent", () => {
    const root = document.documentElement;
    const a = holdScrollLock(document);
    const b = holdScrollLock(document);
    a();
    a();
    expect(root.hasAttribute("data-fx-scroll-lock")).toBe(true);
    b();
    expect(root.hasAttribute("data-fx-scroll-lock")).toBe(false);
  });
});

describe("menu.css contract", () => {
  const css = readFileSync(resolve(__dirname, "../src/menu/menu.css"), "utf8");
  const layoutCss = readFileSync(resolve(__dirname, "../src/layout/layout.css"), "utf8");

  it("rows and buttons keep the 44px touch target", () => {
    expect(css).toMatch(/--fx-menu-row-h: max\(44px, var\(--fx-touch-target-min, 44px\)\)/);
    expect(css).toMatch(/\.fx-menu-toggle \{[^}]*width: var\(--fx-touch-target-min, 44px\)/);
    expect(css).toMatch(/\.fx-menu-quick > \* \{[^}]*height: var\(--fx-touch-target-min, 44px\)/);
  });

  it("the quick slot is always laid out and only its visibility changes (opening never moves the title)", () => {
    const closed = css.match(/\n\.fx-menu-quick \{[^}]*\}/)?.[0] ?? "";
    const open = css.match(/:root\[data-fx-menu="open"\] \.fx-menu-quick \{[^}]*\}/)?.[0] ?? "";
    expect(closed).toMatch(/display: inline-flex;/);
    expect(closed).toMatch(/visibility: hidden;/);
    expect(closed).toMatch(/flex: none;/);
    expect(open).toMatch(/visibility: visible;/);
    expect(open).not.toMatch(/display:/);
    expect(css).not.toMatch(/\.fx-menu-quick[^{]*\{[^}]*display: none/);
  });

  it("every hover has a pressed (:active) twin, and hover is behind (hover: hover)", () => {
    expect(css).toMatch(/\.fx-menu-item:active/);
    expect(css).toMatch(/\.fx-menu-toggle:active/);
    expect(css).toMatch(/@media \(hover: hover\)/);
    const outsideHoverMedia = css.replace(/@media \(hover: hover\) \{[\s\S]*?\n\}/, "");
    expect(outsideHoverMedia).not.toMatch(/:hover/);
  });

  it("colours come from --fx-* tokens only (no hex literals)", () => {
    expect(css).not.toMatch(/#[0-9a-fA-F]{3,8}\b/);
  });

  it("the open panel is solid: no alpha background, no backdrop-filter (page text ghosted through in WebKit)", () => {
    const panel = css.match(/\n\.fx-menu-panel \{[^}]*\}/)?.[0] ?? "";
    expect(panel).toMatch(/background: rgb\(var\(--fx-panel-strong[^/;]*\);/);
    expect(css).not.toMatch(/backdrop-filter/);
  });

  it("reduced motion turns the panel and burger animation off", () => {
    expect(css).toMatch(/prefers-reduced-motion: reduce[\s\S]*\.fx-menu-panel/);
  });

  it("the scroll lock rule lives in layout.css", () => {
    expect(layoutCss).toMatch(/:root\[data-fx-scroll-lock\] \.fx-content \{[^}]*overflow: hidden/);
  });
});

describe("fonts.css", () => {
  const css = readFileSync(resolve(__dirname, "../src/fonts/fonts.css"), "utf8");
  it("declares the two families the tokens name, from files that ship beside it", () => {
    expect(css).toMatch(/font-family: "Geist";/);
    expect(css).toMatch(/font-family: "Geist Mono";/);
    expect(css).toMatch(/font-display: swap/);
    for (const file of ["Geist-Variable.woff2", "GeistMono-Variable.woff2", "OFL.txt"]) {
      expect(readFileSync(resolve(__dirname, "../src/fonts", file)).length).toBeGreaterThan(1000);
    }
  });
});
