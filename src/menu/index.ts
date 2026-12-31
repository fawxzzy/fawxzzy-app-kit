/**
 * Header drop-down main menu: one three-line toggle in the header's trailing slot turns into an X and drops a
 * panel of icon rows under it. DOM port of Mazer's canvas menu (Mazer src/legacy-runtime/legacyMenuDropdown.ts,
 * owner pick "Menu A: Dropdown panel", 2026-11-19) and of Fitness's removed AppNav (git 0a73128f4^).
 *
 * Framework-free: the app renders the markup (classes in menu.css), this controller wires behaviour:
 *  - toggle click opens/closes; aria-expanded + aria-controls on the toggle, data-state on toggle and panel
 *  - outside pointerdown, Escape, a row pick, or the X closes; Escape and the X return focus to the toggle
 *  - on open the current row (aria-current) or the first row gets focus; ArrowUp/ArrowDown/Home/End move between rows
 *  - Tab stays inside toggle + panel + quick buttons while open
 *  - content behind is frozen: html[data-fx-menu="open"] + the shared holdScrollLock() and `inert` on the freeze targets
 *  - the panel is placed under the toggle from its measured rect (--fx-menu-top / --fx-menu-right), so the header
 *    height and the safe-area insets never have to be guessed
 */

import { holdScrollLock } from "../layout/index.js";

export interface AppMenuOptions {
  /** The header button (.fx-menu-toggle). */
  toggle: HTMLElement;
  /** The drop-down panel (.fx-menu-panel). Needs an id for aria-controls (one is assigned if missing). */
  panel: HTMLElement;
  /** Elements made `inert` while open (typically the scrolling content and the bottom dock). */
  freeze?: ReadonlyArray<HTMLElement | null | undefined>;
  /** Extra elements that count as "inside" (header quick buttons shown only while open). */
  inside?: ReadonlyArray<HTMLElement | null | undefined>;
  /** Called after every open/close. */
  onOpenChange?: (open: boolean) => void;
  /** Defaults to the toggle's ownerDocument. */
  document?: Document;
}

export interface AppMenuController {
  open(): void;
  close(options?: { returnFocus?: boolean }): void;
  toggle(): void;
  isOpen(): boolean;
  /** Re-measure the panel position (call after a layout change while open). */
  place(): void;
  destroy(): void;
}

/** Row selector: links and buttons inside the panel that are not disabled. */
export const MENU_ITEM_SELECTOR = "a[href], button:not([disabled])";
/** Gap between the toggle's bottom edge and the panel (Mazer: 4px). */
export const MENU_GAP_PX = 4;
/** Minimum distance between the panel and the viewport edge (Mazer: 8px + safe area). */
export const MENU_EDGE_PX = 8;

let idCounter = 0;

export function createAppMenu(options: AppMenuOptions): AppMenuController {
  const { toggle, panel } = options;
  const doc = options.document ?? toggle.ownerDocument;
  const win = doc.defaultView;
  const root = doc.documentElement;
  let open = false;
  let destroyed = false;
  let releaseLock: (() => void) | null = null;

  if (!panel.id) panel.id = `fx-menu-panel-${++idCounter}`;
  toggle.setAttribute("aria-controls", panel.id);
  toggle.setAttribute("aria-expanded", "false");
  toggle.setAttribute("aria-haspopup", "true");
  if (!toggle.getAttribute("aria-label")) toggle.setAttribute("aria-label", "Open menu");
  toggle.dataset.state = "closed";
  panel.dataset.state = "closed";
  panel.hidden = false;
  panel.setAttribute("aria-hidden", "true");

  const freezeTargets = () => (options.freeze ?? []).filter((el): el is HTMLElement => Boolean(el));
  const insideTargets = () => (options.inside ?? []).filter((el): el is HTMLElement => Boolean(el));
  const items = () => [...panel.querySelectorAll<HTMLElement>(MENU_ITEM_SELECTOR)];
  const isInside = (node: EventTarget | null) =>
    node instanceof Node && (toggle.contains(node) || panel.contains(node) || insideTargets().some((el) => el.contains(node)));

  const place = () => {
    const rect = toggle.getBoundingClientRect();
    const viewportWidth = win?.innerWidth ?? root.clientWidth;
    panel.style.setProperty("--fx-menu-top", `${Math.round(rect.bottom + MENU_GAP_PX)}px`);
    panel.style.setProperty("--fx-menu-right", `${Math.max(MENU_EDGE_PX, Math.round(viewportWidth - rect.right))}px`);
  };

  const setState = (next: boolean) => {
    open = next;
    const state = next ? "open" : "closed";
    toggle.dataset.state = state;
    panel.dataset.state = state;
    toggle.setAttribute("aria-expanded", String(next));
    toggle.setAttribute("aria-label", next ? "Close menu" : "Open menu");
    panel.setAttribute("aria-hidden", String(!next));
    if (next) {
      root.setAttribute("data-fx-menu", "open");
      releaseLock ??= holdScrollLock(doc);
    } else {
      root.removeAttribute("data-fx-menu");
      releaseLock?.();
      releaseLock = null;
    }
    for (const el of freezeTargets()) {
      if (next) el.setAttribute("inert", "");
      else el.removeAttribute("inert");
    }
    options.onOpenChange?.(next);
  };

  const focusRow = (index: number) => {
    const rows = items();
    if (rows.length === 0) return;
    const wrapped = ((index % rows.length) + rows.length) % rows.length;
    rows[wrapped]?.focus();
  };

  const controller: AppMenuController = {
    open() {
      if (open || destroyed) return;
      place();
      setState(true);
      const rows = items();
      const current = rows.findIndex((row) => row.getAttribute("aria-current") === "page");
      focusRow(current >= 0 ? current : 0);
    },
    close({ returnFocus = true } = {}) {
      if (!open) return;
      setState(false);
      if (returnFocus) toggle.focus();
    },
    toggle() {
      if (open) controller.close();
      else controller.open();
    },
    isOpen: () => open,
    place,
    destroy() {
      if (destroyed) return;
      if (open) setState(false);
      destroyed = true;
      toggle.removeEventListener("click", onToggleClick);
      panel.removeEventListener("click", onPanelClick);
      doc.removeEventListener("pointerdown", onDocPointerDown, true);
      doc.removeEventListener("keydown", onDocKeyDown, true);
      win?.removeEventListener("resize", onResize);
    },
  };

  function onToggleClick(event: Event) {
    event.preventDefault();
    controller.toggle();
  }

  function onPanelClick(event: Event) {
    const target = event.target instanceof Element ? event.target.closest(MENU_ITEM_SELECTOR) : null;
    if (!target || !panel.contains(target)) return;
    // A pick navigates; the app moves focus to the new screen, so focus is not pulled back to the toggle.
    controller.close({ returnFocus: false });
  }

  function onDocPointerDown(event: Event) {
    if (!open || isInside(event.target)) return;
    // The tap only closes the menu; it never reaches the frozen content behind (Mazer: no tap starts a run).
    event.preventDefault();
    event.stopPropagation();
    controller.close({ returnFocus: false });
  }

  function onDocKeyDown(event: KeyboardEvent) {
    if (!open) return;
    if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      controller.close();
      return;
    }
    const rows = items();
    const at = rows.indexOf(doc.activeElement as HTMLElement);
    if (event.key === "ArrowDown") {
      event.preventDefault();
      focusRow(at + 1);
    } else if (event.key === "ArrowUp") {
      event.preventDefault();
      focusRow(at < 0 ? rows.length - 1 : at - 1);
    } else if (event.key === "Home") {
      event.preventDefault();
      focusRow(0);
    } else if (event.key === "End") {
      event.preventDefault();
      focusRow(rows.length - 1);
    } else if (event.key === "Tab") {
      const ring = [...insideTargets().flatMap((el) => [...el.querySelectorAll<HTMLElement>(MENU_ITEM_SELECTOR)]), toggle, ...rows];
      const first = ring[0];
      const last = ring[ring.length - 1];
      if (!first || !last) return;
      if (event.shiftKey && doc.activeElement === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && doc.activeElement === last) {
        event.preventDefault();
        first.focus();
      } else if (!ring.includes(doc.activeElement as HTMLElement)) {
        event.preventDefault();
        first.focus();
      }
    }
  }

  function onResize() {
    if (open) place();
  }

  toggle.addEventListener("click", onToggleClick);
  panel.addEventListener("click", onPanelClick);
  doc.addEventListener("pointerdown", onDocPointerDown, true);
  doc.addEventListener("keydown", onDocKeyDown, true);
  win?.addEventListener("resize", onResize);

  return controller;
}
