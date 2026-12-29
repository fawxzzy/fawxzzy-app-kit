import { describe, expect, it, vi } from "vitest";
import {
  getPushSupport,
  isPushSupported,
  PushError,
  subscribe,
  unsubscribe,
  urlBase64ToUint8Array,
} from "../src/push/index.js";
import type { PushEnvironment } from "../src/push/index.js";

const IPHONE = "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 Mobile/15E148";
const ANDROID = "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 Chrome/130.0.0.0 Mobile Safari/537.36";

const VAPID_PUBLIC_KEY =
  "BEl62iUYgUivxIkv69yViEuiBIa-Ib9-SkvMeAtA3LFgDzkrxZJjSgSnfckjBJuBkr3qBUYIHBQFLXYp5Nksh8U";

function fullEnv(overrides: Partial<PushEnvironment> = {}): PushEnvironment {
  return {
    navigator: { userAgent: ANDROID, serviceWorker: {} },
    PushManager: class {},
    Notification: { permission: "default" },
    ...overrides,
  };
}

function fakeSubscription(overrides: { endpoint?: string; keys?: { p256dh?: string; auth?: string } | undefined } = {}) {
  const endpoint = overrides.endpoint ?? "https://push.example/send/abc";
  const unsubscribeFn = vi.fn(async () => true);
  const keys = "keys" in overrides ? overrides.keys : { p256dh: "p256dh-key", auth: "auth-secret" };
  const subscription = {
    endpoint,
    unsubscribe: unsubscribeFn,
    toJSON: () => ({ endpoint, expirationTime: null, keys }),
  } as unknown as PushSubscription;
  return { subscription, unsubscribe: unsubscribeFn };
}

function fakeRegistration(existing: PushSubscription | null, created?: PushSubscription) {
  const getSubscription = vi.fn(async () => existing);
  const subscribeFn = vi.fn(async (_options?: PushSubscriptionOptionsInit) => {
    if (!created) throw new Error("subscribe was not expected");
    return created;
  });
  return { registration: { pushManager: { getSubscription, subscribe: subscribeFn } } as unknown as ServiceWorkerRegistration, getSubscription, subscribe: subscribeFn };
}

describe("getPushSupport", () => {
  it("is supported when every push API exists", () => {
    expect(getPushSupport(fullEnv())).toBe("supported");
    expect(isPushSupported(fullEnv())).toBe(true);
  });

  it.each([
    ["service workers", { navigator: { userAgent: ANDROID } }],
    ["PushManager", { PushManager: undefined }],
    ["Notification", { Notification: undefined }],
  ])("is unsupported without %s", (_label, overrides) => {
    expect(getPushSupport(fullEnv(overrides))).toBe("unsupported");
    expect(isPushSupported(fullEnv(overrides))).toBe(false);
  });

  it("asks an iOS Safari tab to install first, whether or not the APIs are exposed", () => {
    const withApis = fullEnv({ navigator: { userAgent: IPHONE, serviceWorker: {}, standalone: false } });
    expect(getPushSupport(withApis)).toBe("ios-needs-install");
    const withoutApis = fullEnv({ navigator: { userAgent: IPHONE }, PushManager: undefined, Notification: undefined });
    expect(getPushSupport(withoutApis)).toBe("ios-needs-install");
    expect(isPushSupported(withApis)).toBe(false);
  });

  it("supports an installed iOS app by navigator.standalone or display-mode", () => {
    const byNavigator = fullEnv({ navigator: { userAgent: IPHONE, serviceWorker: {}, standalone: true } });
    expect(getPushSupport(byNavigator)).toBe("supported");
    const byMedia = fullEnv({
      navigator: { userAgent: IPHONE, serviceWorker: {} },
      matchMedia: (query) => ({ matches: query === "(display-mode: standalone)" }),
    });
    expect(getPushSupport(byMedia)).toBe("supported");
  });

  it("treats iPadOS posing as a Mac like iOS", () => {
    const env = fullEnv({ navigator: { userAgent: "Macintosh", platform: "MacIntel", maxTouchPoints: 5, serviceWorker: {} } });
    expect(getPushSupport(env)).toBe("ios-needs-install");
  });

  it("does not treat a real Mac as iOS", () => {
    const env = fullEnv({ navigator: { userAgent: "Macintosh", platform: "MacIntel", maxTouchPoints: 0, serviceWorker: {} } });
    expect(getPushSupport(env)).toBe("supported");
  });

  it("treats a throwing matchMedia as not standalone", () => {
    const env = fullEnv({
      navigator: { userAgent: IPHONE, serviceWorker: {} },
      matchMedia: () => {
        throw new Error("unsupported");
      },
    });
    expect(getPushSupport(env)).toBe("ios-needs-install");
  });

  it("reads the real jsdom window by default", () => {
    expect(getPushSupport()).toBe("unsupported");
  });
});

describe("urlBase64ToUint8Array", () => {
  it("converts a real VAPID public key to its 65 uncompressed point bytes", () => {
    const bytes = urlBase64ToUint8Array(VAPID_PUBLIC_KEY);
    expect(bytes).toHaveLength(65);
    expect(bytes[0]).toBe(4);
    expect(Buffer.from(bytes).toString("base64url")).toBe(VAPID_PUBLIC_KEY);
  });

  it("decodes url-safe characters and restores padding", () => {
    expect(Array.from(urlBase64ToUint8Array("-__-"))).toEqual([251, 255, 254]);
    expect(Array.from(urlBase64ToUint8Array("AQ"))).toEqual([1]);
    expect(Array.from(urlBase64ToUint8Array("AQI"))).toEqual([1, 2]);
    expect(Array.from(urlBase64ToUint8Array(""))).toEqual([]);
  });

  it("throws invalid-key for text that is not base64", () => {
    expect(() => urlBase64ToUint8Array("not*base64!")).toThrow(PushError);
    try {
      urlBase64ToUint8Array("not*base64!");
    } catch (error) {
      expect((error as PushError).code).toBe("invalid-key");
    }
  });
});

describe("subscribe", () => {
  it("creates a user-visible subscription with the VAPID key and returns its JSON", async () => {
    const created = fakeSubscription({ endpoint: "https://push.example/new" });
    const { registration, subscribe: pushSubscribe } = fakeRegistration(null, created.subscription);

    const result = await subscribe(registration, VAPID_PUBLIC_KEY, fullEnv());

    expect(result).toEqual({
      endpoint: "https://push.example/new",
      expirationTime: null,
      keys: { p256dh: "p256dh-key", auth: "auth-secret" },
    });
    expect(pushSubscribe).toHaveBeenCalledTimes(1);
    const options = pushSubscribe.mock.calls[0]?.[0];
    expect(options?.userVisibleOnly).toBe(true);
    expect(Buffer.from(options?.applicationServerKey as Uint8Array).toString("base64url")).toBe(VAPID_PUBLIC_KEY);
  });

  it("reuses an existing subscription without creating another", async () => {
    const existing = fakeSubscription({ endpoint: "https://push.example/existing" });
    const { registration, subscribe: pushSubscribe } = fakeRegistration(existing.subscription);

    const result = await subscribe(registration, VAPID_PUBLIC_KEY, fullEnv());

    expect(result.endpoint).toBe("https://push.example/existing");
    expect(pushSubscribe).not.toHaveBeenCalled();
  });

  it("refuses when notifications are denied and does not touch the push manager", async () => {
    const { registration, getSubscription, subscribe: pushSubscribe } = fakeRegistration(null);
    const env = fullEnv({ Notification: { permission: "denied" } });
    await expect(subscribe(registration, VAPID_PUBLIC_KEY, env)).rejects.toMatchObject({
      name: "PushError",
      code: "permission-denied",
    });
    expect(getSubscription).not.toHaveBeenCalled();
    expect(pushSubscribe).not.toHaveBeenCalled();
  });

  it("rejects an incomplete browser subscription", async () => {
    const created = fakeSubscription({ keys: { p256dh: "only-one" } });
    const { registration } = fakeRegistration(null, created.subscription);
    await expect(subscribe(registration, VAPID_PUBLIC_KEY, fullEnv())).rejects.toMatchObject({
      code: "invalid-subscription",
    });

    const noKeys = fakeSubscription({ keys: undefined });
    await expect(subscribe(fakeRegistration(noKeys.subscription).registration, VAPID_PUBLIC_KEY, fullEnv())).rejects.toMatchObject({
      code: "invalid-subscription",
    });
  });

  it("rejects an invalid VAPID key before subscribing", async () => {
    const { registration, subscribe: pushSubscribe } = fakeRegistration(null);
    await expect(subscribe(registration, "!!", fullEnv())).rejects.toMatchObject({ code: "invalid-key" });
    expect(pushSubscribe).not.toHaveBeenCalled();
  });
});

describe("unsubscribe", () => {
  it("unsubscribes and returns the removed endpoint", async () => {
    const existing = fakeSubscription({ endpoint: "https://push.example/gone" });
    const { registration } = fakeRegistration(existing.subscription);
    expect(await unsubscribe(registration)).toBe("https://push.example/gone");
    expect(existing.unsubscribe).toHaveBeenCalledTimes(1);
  });

  it("returns null when there is no subscription", async () => {
    const { registration } = fakeRegistration(null);
    expect(await unsubscribe(registration)).toBeNull();
  });
});
