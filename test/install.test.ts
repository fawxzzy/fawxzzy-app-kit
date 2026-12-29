import { describe, expect, it, vi } from "vitest";
import {
  createInstallController,
  DEFAULT_INSTALL_STORAGE_KEY,
  detectPlatform,
  isIosInAppBrowser,
  isStandalone,
} from "../src/install/index.js";
import type { InstallNavigatorLike, InstallState, InstallWindowLike } from "../src/install/index.js";
import { MemoryStorage } from "./helpers/storage.js";

const IPHONE_SAFARI =
  "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1";
const IPHONE_INSTAGRAM = `${IPHONE_SAFARI} Instagram 340.0.0.0`;
const ANDROID_CHROME =
  "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Mobile Safari/537.36";
const DESKTOP_CHROME =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36";

function createWindow(navigator: InstallNavigatorLike, options: { displayModeStandalone?: boolean; storage?: MemoryStorage } = {}) {
  const target = new EventTarget();
  const storage = options.storage ?? new MemoryStorage();
  const win: InstallWindowLike = {
    navigator,
    localStorage: storage,
    matchMedia: (query) => ({ matches: Boolean(options.displayModeStandalone) && query === "(display-mode: standalone)" }),
    addEventListener: (type, listener) => target.addEventListener(type, listener),
    removeEventListener: (type, listener) => target.removeEventListener(type, listener),
  };
  return { win, target, storage };
}

function installPromptEvent(outcome: "accepted" | "dismissed") {
  const event = new Event("beforeinstallprompt", { cancelable: true });
  const prompt = vi.fn(async () => undefined);
  Object.assign(event, { prompt, userChoice: Promise.resolve({ outcome }) });
  return { event, prompt };
}

describe("detectPlatform", () => {
  it.each([
    ["iPhone Safari", { userAgent: IPHONE_SAFARI }, "ios"],
    ["iPadOS posing as a Mac", { userAgent: DESKTOP_CHROME, platform: "MacIntel", maxTouchPoints: 5 }, "ios"],
    ["a real Mac", { userAgent: DESKTOP_CHROME, platform: "MacIntel", maxTouchPoints: 0 }, "desktop"],
    ["Android Chrome", { userAgent: ANDROID_CHROME }, "android"],
    ["desktop Chrome", { userAgent: DESKTOP_CHROME, platform: "Win32" }, "desktop"],
    ["an empty navigator", {}, "desktop"],
  ] as const)("classifies %s", (_label, navigator, expected) => {
    expect(detectPlatform(navigator)).toBe(expected);
  });
});

describe("isStandalone", () => {
  it("is true for iOS navigator.standalone", () => {
    expect(isStandalone({ navigator: { standalone: true } })).toBe(true);
  });

  it("is true for the display-mode media query", () => {
    expect(isStandalone(createWindow({}, { displayModeStandalone: true }).win)).toBe(true);
  });

  it("is false in a browser tab and when matchMedia throws", () => {
    expect(isStandalone(createWindow({ standalone: false }).win)).toBe(false);
    expect(
      isStandalone({
        navigator: {},
        matchMedia: () => {
          throw new Error("unsupported");
        },
      }),
    ).toBe(false);
  });
});

describe("isIosInAppBrowser", () => {
  it("flags iOS in-app browsers only", () => {
    expect(isIosInAppBrowser({ userAgent: IPHONE_INSTAGRAM })).toBe(true);
    expect(isIosInAppBrowser({ userAgent: IPHONE_SAFARI })).toBe(false);
    expect(isIosInAppBrowser({ userAgent: `${ANDROID_CHROME} Instagram 340` })).toBe(false);
  });
});

describe("createInstallController", () => {
  it("reports an iOS Safari tab with the add-to-home-screen hint", () => {
    const { win } = createWindow({ userAgent: IPHONE_SAFARI, standalone: false });
    expect(createInstallController({ window: win }).getState()).toEqual({
      platform: "ios",
      standalone: false,
      installed: false,
      canPrompt: false,
      showIosHint: true,
      iosInAppBrowser: false,
    });
  });

  it("detects iOS standalone and hides the hint", () => {
    const { win } = createWindow({ userAgent: IPHONE_SAFARI, standalone: true });
    expect(createInstallController({ window: win }).getState()).toEqual({
      platform: "ios",
      standalone: true,
      installed: true,
      canPrompt: false,
      showIosHint: false,
      iosInAppBrowser: false,
    });
  });

  it("reports an iOS in-app browser instead of the hint", () => {
    const { win } = createWindow({ userAgent: IPHONE_INSTAGRAM });
    const state = createInstallController({ window: win }).getState();
    expect(state.iosInAppBrowser).toBe(true);
    expect(state.showIosHint).toBe(false);
  });

  it("never shows the iOS hint on Android or desktop", () => {
    expect(createInstallController({ window: createWindow({ userAgent: ANDROID_CHROME }).win }).getState().showIosHint).toBe(false);
    expect(createInstallController({ window: createWindow({ userAgent: DESKTOP_CHROME }).win }).getState().showIosHint).toBe(false);
  });

  it("captures beforeinstallprompt, prevents the mini-infobar and notifies subscribers", () => {
    const { win, target } = createWindow({ userAgent: ANDROID_CHROME });
    const controller = createInstallController({ window: win });
    const states: InstallState[] = [];
    controller.subscribe((state) => states.push(state));
    const { event } = installPromptEvent("accepted");

    target.dispatchEvent(event);

    expect(event.defaultPrevented).toBe(true);
    expect(controller.getState().canPrompt).toBe(true);
    expect(states).toHaveLength(1);
    expect(states[0]?.canPrompt).toBe(true);
  });

  it("ignores a beforeinstallprompt event without a prompt function", () => {
    const { win, target } = createWindow({ userAgent: ANDROID_CHROME });
    const controller = createInstallController({ window: win });
    const event = new Event("beforeinstallprompt", { cancelable: true });
    target.dispatchEvent(event);
    expect(event.defaultPrevented).toBe(false);
    expect(controller.getState().canPrompt).toBe(false);
  });

  it("replays the captured prompt and marks the app installed when accepted", async () => {
    const { win, target } = createWindow({ userAgent: ANDROID_CHROME });
    const controller = createInstallController({ window: win });
    const { event, prompt } = installPromptEvent("accepted");
    target.dispatchEvent(event);

    expect(await controller.prompt()).toBe("accepted");

    expect(prompt).toHaveBeenCalledTimes(1);
    expect(controller.getState().installed).toBe(true);
    expect(controller.getState().canPrompt).toBe(false);
    expect(await controller.prompt()).toBe("unavailable");
    expect(prompt).toHaveBeenCalledTimes(1);
  });

  it("consumes the prompt when dismissed but stays not installed", async () => {
    const { win, target } = createWindow({ userAgent: ANDROID_CHROME });
    const controller = createInstallController({ window: win });
    target.dispatchEvent(installPromptEvent("dismissed").event);

    expect(await controller.prompt()).toBe("dismissed");

    expect(controller.getState().installed).toBe(false);
    expect(controller.getState().canPrompt).toBe(false);
    expect(await controller.prompt()).toBe("unavailable");
  });

  it("returns unavailable without a captured prompt", async () => {
    const { win } = createWindow({ userAgent: DESKTOP_CHROME });
    expect(await createInstallController({ window: win }).prompt()).toBe("unavailable");
  });

  it("marks the app installed and drops the prompt on appinstalled", () => {
    const { win, target } = createWindow({ userAgent: ANDROID_CHROME });
    const controller = createInstallController({ window: win });
    target.dispatchEvent(installPromptEvent("accepted").event);
    const states: InstallState[] = [];
    controller.subscribe((state) => states.push(state));

    target.dispatchEvent(new Event("appinstalled"));

    expect(controller.getState().installed).toBe(true);
    expect(controller.getState().canPrompt).toBe(false);
    expect(states).toHaveLength(1);
  });

  it("does not notify when nothing changed", () => {
    const { win, target } = createWindow({ userAgent: DESKTOP_CHROME });
    const controller = createInstallController({ window: win });
    const listener = vi.fn();
    controller.subscribe(listener);
    target.dispatchEvent(new Event("appinstalled"));
    target.dispatchEvent(new Event("appinstalled"));
    expect(listener).toHaveBeenCalledTimes(1);
  });

  it("persists the iOS hint dismissal across controllers", () => {
    const first = createWindow({ userAgent: IPHONE_SAFARI });
    const controller = createInstallController({ window: first.win });
    const listener = vi.fn();
    controller.subscribe(listener);

    controller.dismissIosHint();

    expect(controller.getState().showIosHint).toBe(false);
    expect(first.storage.getItem(DEFAULT_INSTALL_STORAGE_KEY)).toBe("1");
    expect(listener).toHaveBeenCalledTimes(1);

    const second = createWindow({ userAgent: IPHONE_SAFARI }, { storage: first.storage });
    expect(createInstallController({ window: second.win }).getState().showIosHint).toBe(false);
  });

  it("uses a custom storage key and survives storage that throws", () => {
    const { win, storage } = createWindow({ userAgent: IPHONE_SAFARI });
    createInstallController({ window: win, storageKey: "app.hint" }).dismissIosHint();
    expect(storage.getItem("app.hint")).toBe("1");
    expect(storage.getItem(DEFAULT_INSTALL_STORAGE_KEY)).toBeNull();

    vi.spyOn(storage, "setItem").mockImplementation(() => {
      throw new Error("denied");
    });
    const controller = createInstallController({ window: win, storageKey: "other.hint" });
    controller.dismissIosHint();
    expect(controller.getState().showIosHint).toBe(false);
  });

  it("unsubscribes listeners and removes the window listeners on destroy", () => {
    const { win, target } = createWindow({ userAgent: ANDROID_CHROME });
    const controller = createInstallController({ window: win });
    const kept = vi.fn();
    const dropped = vi.fn();
    controller.subscribe(kept);
    controller.subscribe(dropped)();

    controller.destroy();
    const { event } = installPromptEvent("accepted");
    target.dispatchEvent(event);
    target.dispatchEvent(new Event("appinstalled"));

    expect(dropped).not.toHaveBeenCalled();
    expect(kept).not.toHaveBeenCalled();
    expect(event.defaultPrevented).toBe(false);
    expect(controller.getState().canPrompt).toBe(false);
  });

  it("runs against the real jsdom window by default", () => {
    const controller = createInstallController();
    expect(controller.getState().platform).toBe("desktop");
    expect(controller.getState().standalone).toBe(false);
    controller.destroy();
  });
});
