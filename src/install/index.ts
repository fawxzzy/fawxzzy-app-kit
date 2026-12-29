export type InstallPlatform = "ios" | "android" | "desktop";
export type InstallPromptOutcome = "accepted" | "dismissed" | "unavailable";

export interface BeforeInstallPromptEventLike extends Event {
  prompt(): Promise<void>;
  userChoice: Promise<{ outcome: "accepted" | "dismissed"; platform?: string }>;
}

export interface InstallState {
  platform: InstallPlatform;
  /** Running as an installed app (display-mode standalone, or iOS navigator.standalone). */
  standalone: boolean;
  /** Standalone, or the browser reported appinstalled. */
  installed: boolean;
  /** A captured beforeinstallprompt can be replayed with prompt(). */
  canPrompt: boolean;
  /** iOS Safari cannot prompt: show the Share > Add to Home Screen hint. False once dismissed or installed. */
  showIosHint: boolean;
  /** iOS in-app browsers (Instagram, TikTok, ...) cannot install at all; the user must open Safari. */
  iosInAppBrowser: boolean;
}

export interface InstallNavigatorLike {
  userAgent?: string;
  platform?: string;
  maxTouchPoints?: number;
  standalone?: boolean;
}

export interface InstallWindowLike {
  navigator: InstallNavigatorLike;
  localStorage?: Pick<Storage, "getItem" | "setItem" | "removeItem">;
  matchMedia?: (query: string) => Pick<MediaQueryList, "matches">;
  addEventListener(type: string, listener: (event: Event) => void): void;
  removeEventListener(type: string, listener: (event: Event) => void): void;
}

export interface InstallControllerOptions {
  window?: InstallWindowLike;
  /** localStorage key for the persisted "do not show the iOS hint again" flag. */
  storageKey?: string;
}

export interface InstallController {
  getState(): InstallState;
  /** Subscribes to state changes; returns an unsubscribe function. getState() returns a new object per change. */
  subscribe(listener: (state: InstallState) => void): () => void;
  /** Replays the captured native prompt (Chromium). Must run from a user gesture. */
  prompt(): Promise<InstallPromptOutcome>;
  /** Persistently hides the iOS add-to-home-screen hint. */
  dismissIosHint(): void;
  /** Removes every listener the controller added. */
  destroy(): void;
}

export const DEFAULT_INSTALL_STORAGE_KEY = "fawxzzy.install.ios-hint-dismissed.v1";

// Same sandboxed-WebView list Mazer ported from Fitness.
const IOS_IN_APP_BROWSER =
  /(TikTok|musical_ly|Instagram|FBAN|FBAV|Messenger|Twitter|Line|LinkedInApp|Pinterest|Snapchat|Discord|WhatsApp|Telegram|MicroMessenger|LinkMe|Linktree|Beacons)/i;

export function detectPlatform(nav: InstallNavigatorLike): InstallPlatform {
  const userAgent = (nav.userAgent ?? "").toLowerCase();
  const platform = (nav.platform ?? "").toLowerCase();
  // iPadOS 13+ reports a Mac platform; touch points tell it apart from a real Mac.
  if (/iphone|ipad|ipod/.test(userAgent) || (platform.includes("mac") && (nav.maxTouchPoints ?? 0) > 1)) return "ios";
  if (/android/.test(userAgent)) return "android";
  return "desktop";
}

export function isStandalone(win: Pick<InstallWindowLike, "navigator" | "matchMedia">): boolean {
  if (win.navigator.standalone === true) return true;
  try {
    return win.matchMedia?.("(display-mode: standalone)").matches ?? false;
  } catch {
    return false;
  }
}

export function isIosInAppBrowser(nav: InstallNavigatorLike): boolean {
  return detectPlatform(nav) === "ios" && IOS_IN_APP_BROWSER.test(nav.userAgent ?? "");
}

const isPromptEvent = (event: Event): event is BeforeInstallPromptEventLike =>
  typeof (event as Partial<BeforeInstallPromptEventLike>).prompt === "function";

export function createInstallController(options: InstallControllerOptions = {}): InstallController {
  const win: InstallWindowLike =
    options.window ?? (typeof window === "undefined" ? undefined : (window as unknown as InstallWindowLike)) ?? missingWindow();
  const storageKey = options.storageKey ?? DEFAULT_INSTALL_STORAGE_KEY;
  const listeners = new Set<(state: InstallState) => void>();

  let deferred: BeforeInstallPromptEventLike | null = null;
  let installedEvent = false;
  let hintDismissed = readDismissed();
  let prompting = false;
  let state = compute();

  function readDismissed(): boolean {
    try {
      return win.localStorage?.getItem(storageKey) === "1";
    } catch {
      return false;
    }
  }

  function compute(): InstallState {
    const platform = detectPlatform(win.navigator);
    const standalone = isStandalone(win);
    const installed = standalone || installedEvent;
    const inApp = !installed && isIosInAppBrowser(win.navigator);
    return {
      platform,
      standalone,
      installed,
      canPrompt: !installed && deferred !== null,
      showIosHint: platform === "ios" && !installed && !inApp && !hintDismissed,
      iosInAppBrowser: inApp,
    };
  }

  function publish(): void {
    const next = compute();
    const same = (Object.keys(next) as (keyof InstallState)[]).every((key) => next[key] === state[key]);
    if (same) return;
    state = next;
    for (const listener of [...listeners]) listener(state);
  }

  const onBeforeInstallPrompt = (event: Event): void => {
    if (!isPromptEvent(event)) return;
    // Hold the event so the app can replay it from its own button instead of the browser mini-infobar.
    event.preventDefault();
    deferred = event;
    publish();
  };
  const onAppInstalled = (): void => {
    installedEvent = true;
    deferred = null;
    publish();
  };

  win.addEventListener("beforeinstallprompt", onBeforeInstallPrompt);
  win.addEventListener("appinstalled", onAppInstalled);

  return {
    getState: () => state,

    subscribe(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },

    async prompt() {
      const event = deferred;
      if (!event || prompting || state.installed) return "unavailable";
      prompting = true;
      try {
        await event.prompt();
        const choice = await event.userChoice;
        // A deferred prompt can be used once either way.
        deferred = null;
        if (choice.outcome === "accepted") installedEvent = true;
        publish();
        return choice.outcome;
      } finally {
        prompting = false;
      }
    },

    dismissIosHint() {
      hintDismissed = true;
      try {
        win.localStorage?.setItem(storageKey, "1");
      } catch {
        // The in-memory flag still hides the hint for this page.
      }
      publish();
    },

    destroy() {
      win.removeEventListener("beforeinstallprompt", onBeforeInstallPrompt);
      win.removeEventListener("appinstalled", onAppInstalled);
      listeners.clear();
    },
  };
}

function missingWindow(): never {
  throw new Error("createInstallController needs a browser window; pass options.window to use it elsewhere");
}
