export interface LayoutRuntime {
  root: Pick<HTMLElement, "setAttribute" | "style">;
  window: {
    navigator: { standalone?: boolean };
    matchMedia?: (query: string) => Pick<MediaQueryList, "matches">;
    visualViewport?: {
      height: number;
      offsetTop: number;
      addEventListener(type: "resize" | "scroll", listener: () => void): void;
      removeEventListener(type: "resize" | "scroll", listener: () => void): void;
    } | null;
    addEventListener(type: "resize" | "orientationchange", listener: () => void): void;
    removeEventListener(type: "resize" | "orientationchange", listener: () => void): void;
  };
  ResizeObserver?: new (callback: () => void) => {
    observe(target: Element): void;
    disconnect(): void;
  };
}

export interface InitLayoutOptions {
  /** The bottom nav dock element (.fx-dock). Its rendered height is measured and published. */
  dock?: HTMLElement | null;
  runtime?: LayoutRuntime;
}

export function isStandaloneDisplay(win: Pick<LayoutRuntime["window"], "navigator" | "matchMedia">): boolean {
  if (win.navigator.standalone === true) return true;
  try {
    return win.matchMedia?.("(display-mode: standalone)").matches ?? false;
  } catch {
    return false;
  }
}

function defaultRuntime(): LayoutRuntime {
  if (typeof window === "undefined") {
    throw new Error("initLayout needs a browser window; pass a runtime to use it elsewhere");
  }
  return {
    root: document.documentElement,
    window: window as unknown as LayoutRuntime["window"],
    ResizeObserver: typeof ResizeObserver === "undefined" ? undefined : ResizeObserver,
  };
}

/**
 * Wires the runtime half of layout.css:
 *  - html[data-display-mode="standalone"|"browser"]
 *  - --fx-dock-measured-h from the dock's real rendered height (ResizeObserver, never a guess)
 *  - --fx-vv-top and --fx-vv-height from visualViewport resize/scroll, so the on-screen keyboard and
 *    pinch zoom do not desync the top offset.
 * Returns a cleanup function.
 */
export function initLayout(options: InitLayoutOptions = {}): () => void {
  const runtime = options.runtime ?? defaultRuntime();
  const { root, window: win } = runtime;
  const dock = options.dock ?? null;

  const syncDisplayMode = () => {
    root.setAttribute("data-display-mode", isStandaloneDisplay(win) ? "standalone" : "browser");
  };
  const syncDock = () => {
    if (!dock) return;
    const height = dock.getBoundingClientRect().height;
    if (height > 0) root.style.setProperty("--fx-dock-measured-h", `${Math.ceil(height)}px`);
  };
  const syncViewport = () => {
    const viewport = win.visualViewport;
    if (!viewport) return;
    root.style.setProperty("--fx-vv-top", `${Math.max(0, Math.round(viewport.offsetTop))}px`);
    // Published for consumers that care about the keyboard. layout.css never sizes the shell from it:
    // visualViewport.height under-reports in iOS standalone, which is what causes the bottom gap.
    root.style.setProperty("--fx-vv-height", `${Math.round(viewport.height)}px`);
  };
  const syncAll = () => {
    syncDisplayMode();
    syncDock();
    syncViewport();
  };

  syncAll();
  const observer = dock && runtime.ResizeObserver ? new runtime.ResizeObserver(syncDock) : null;
  if (dock) observer?.observe(dock);
  win.visualViewport?.addEventListener("resize", syncViewport);
  win.visualViewport?.addEventListener("scroll", syncViewport);
  win.addEventListener("resize", syncAll);
  win.addEventListener("orientationchange", syncAll);

  return () => {
    observer?.disconnect();
    win.visualViewport?.removeEventListener("resize", syncViewport);
    win.visualViewport?.removeEventListener("scroll", syncViewport);
    win.removeEventListener("resize", syncAll);
    win.removeEventListener("orientationchange", syncAll);
  };
}

const scrollLocks = new WeakMap<Document, number>();

/**
 * Freezes the scrolling content behind an overlay (sheet, menu, dialog): sets html[data-fx-scroll-lock] while at
 * least one hold is active (layout.css stops .fx-content scrolling and touch scrolling). Reference-counted, so a
 * sheet opened from a menu releases cleanly. Returns the release function (idempotent).
 */
export function holdScrollLock(doc: Document = document): () => void {
  const count = (scrollLocks.get(doc) ?? 0) + 1;
  scrollLocks.set(doc, count);
  doc.documentElement.setAttribute("data-fx-scroll-lock", "");
  let released = false;
  return () => {
    if (released) return;
    released = true;
    const left = Math.max(0, (scrollLocks.get(doc) ?? 1) - 1);
    scrollLocks.set(doc, left);
    if (left === 0) doc.documentElement.removeAttribute("data-fx-scroll-lock");
  };
}
