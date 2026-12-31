export { applyDesign, DESIGN_ATTRIBUTE, DESIGN_NAMES, isDesignName, STRUCTURAL_TOKENS } from "./design.js";
export type { DesignName, DesignRuntime } from "./design.js";

export type ThemeMode = "system" | "light" | "dark";
export type ResolvedTheme = "light" | "dark";

export const DEFAULT_THEME_STORAGE_KEY = "fawxzzy.theme";

export interface ThemeRuntime {
  root: Pick<HTMLElement, "setAttribute" | "removeAttribute">;
  storage: Pick<Storage, "getItem" | "setItem" | "removeItem"> | null;
  matchMedia: ((query: string) => Pick<MediaQueryList, "matches">) | null;
}

const MODES: readonly ThemeMode[] = ["system", "light", "dark"];

export const isThemeMode = (value: unknown): value is ThemeMode =>
  typeof value === "string" && (MODES as readonly string[]).includes(value);

function defaultRuntime(): ThemeRuntime {
  if (typeof document === "undefined") {
    throw new Error("applyTheme needs a DOM; pass a runtime when rendering outside the browser");
  }
  let storage: ThemeRuntime["storage"] = null;
  try {
    storage = window.localStorage;
  } catch {
    storage = null;
  }
  return {
    root: document.documentElement,
    storage,
    matchMedia: typeof window.matchMedia === "function" ? window.matchMedia.bind(window) : null,
  };
}

export function resolveTheme(mode: ThemeMode, runtime: Pick<ThemeRuntime, "matchMedia"> = defaultRuntime()): ResolvedTheme {
  if (mode === "light" || mode === "dark") return mode;
  return runtime.matchMedia?.("(prefers-color-scheme: light)").matches ? "light" : "dark";
}

export function getStoredTheme(
  storageKey: string = DEFAULT_THEME_STORAGE_KEY,
  runtime: Pick<ThemeRuntime, "storage"> = defaultRuntime(),
): ThemeMode {
  try {
    const stored = runtime.storage?.getItem(storageKey);
    return isThemeMode(stored) ? stored : "system";
  } catch {
    return "system";
  }
}

/**
 * Applies and persists a theme. 'light' and 'dark' set data-theme on the root element; 'system' removes
 * it so tokens.css follows prefers-color-scheme. Returns the theme that is actually showing.
 */
export function applyTheme(
  mode: ThemeMode,
  storageKey: string = DEFAULT_THEME_STORAGE_KEY,
  runtime: ThemeRuntime = defaultRuntime(),
): ResolvedTheme {
  if (!isThemeMode(mode)) throw new TypeError(`Unknown theme mode: ${String(mode)}`);
  if (mode === "system") {
    runtime.root.removeAttribute("data-theme");
  } else {
    runtime.root.setAttribute("data-theme", mode);
  }
  const resolved = resolveTheme(mode, runtime);
  try {
    if (mode === "system") runtime.storage?.removeItem(storageKey);
    else runtime.storage?.setItem(storageKey, mode);
  } catch {
    // Private mode or full storage: the theme still applies for this page.
  }
  return resolved;
}

/** Applies the stored choice (or 'system'). Call once, as early as possible, to avoid a flash. */
export function initTheme(storageKey: string = DEFAULT_THEME_STORAGE_KEY, runtime: ThemeRuntime = defaultRuntime()): ThemeMode {
  const mode = getStoredTheme(storageKey, runtime);
  applyTheme(mode, storageKey, runtime);
  return mode;
}
