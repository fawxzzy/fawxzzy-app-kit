export type PushSupport = "supported" | "unsupported" | "ios-needs-install";

export interface PushEnvironment {
  navigator: { userAgent?: string; platform?: string; maxTouchPoints?: number; standalone?: boolean; serviceWorker?: unknown };
  matchMedia?: (query: string) => Pick<MediaQueryList, "matches">;
  PushManager?: unknown;
  Notification?: unknown;
}

export interface WebPushSubscription {
  endpoint: string;
  expirationTime?: number | null;
  keys: { p256dh: string; auth: string };
}

export class PushError extends Error {
  readonly code: "unsupported" | "permission-denied" | "invalid-subscription" | "invalid-key";

  constructor(code: PushError["code"], message: string) {
    super(message);
    this.name = "PushError";
    this.code = code;
  }
}

function defaultEnvironment(): PushEnvironment {
  if (typeof window === "undefined") return { navigator: {} };
  return window as unknown as PushEnvironment;
}

const isIos = (nav: PushEnvironment["navigator"]): boolean =>
  /iphone|ipad|ipod/i.test(nav.userAgent ?? "") ||
  ((nav.platform ?? "").toLowerCase().includes("mac") && (nav.maxTouchPoints ?? 0) > 1);

function isStandalone(env: PushEnvironment): boolean {
  if (env.navigator.standalone === true) return true;
  try {
    return env.matchMedia?.("(display-mode: standalone)").matches ?? false;
  } catch {
    return false;
  }
}

/** Why push is or is not available. iOS only exposes it to an installed (home screen) PWA. */
export function getPushSupport(env: PushEnvironment = defaultEnvironment()): PushSupport {
  if (!("serviceWorker" in env.navigator) || !env.PushManager || !env.Notification) {
    // On iOS Safari tabs the push APIs are absent until the app is installed.
    return isIos(env.navigator) && !isStandalone(env) ? "ios-needs-install" : "unsupported";
  }
  if (isIos(env.navigator) && !isStandalone(env)) return "ios-needs-install";
  return "supported";
}

export function isPushSupported(env: PushEnvironment = defaultEnvironment()): boolean {
  return getPushSupport(env) === "supported";
}

/** Converts a base64url VAPID public key to the bytes pushManager.subscribe expects. */
export function urlBase64ToUint8Array(base64String: string): Uint8Array<ArrayBuffer> {
  const padding = "=".repeat((4 - (base64String.length % 4)) % 4);
  const base64 = (base64String + padding).replace(/-/g, "+").replace(/_/g, "/");
  let raw: string;
  try {
    raw = atob(base64);
  } catch {
    throw new PushError("invalid-key", "The VAPID public key is not valid base64url");
  }
  const bytes = new Uint8Array(new ArrayBuffer(raw.length));
  for (let index = 0; index < raw.length; index += 1) bytes[index] = raw.charCodeAt(index);
  return bytes;
}

function toWebPushSubscription(subscription: PushSubscription): WebPushSubscription {
  const json = subscription.toJSON();
  const { endpoint, keys } = json;
  if (!endpoint || !keys?.p256dh || !keys.auth) {
    throw new PushError("invalid-subscription", "The browser returned an incomplete push subscription");
  }
  return {
    endpoint,
    expirationTime: json.expirationTime ?? null,
    keys: { p256dh: keys.p256dh, auth: keys.auth },
  };
}

/**
 * Subscribes (or reuses the existing subscription) and returns its JSON for your server to store.
 * Call from a user gesture; iOS requires it.
 */
export async function subscribe(
  registration: Pick<ServiceWorkerRegistration, "pushManager">,
  vapidPublicKey: string,
  env: Pick<PushEnvironment, "Notification"> = defaultEnvironment(),
): Promise<WebPushSubscription> {
  const notification = env.Notification as { permission?: string } | undefined;
  if (notification?.permission === "denied") {
    throw new PushError("permission-denied", "Notifications are blocked for this site");
  }
  const existing = await registration.pushManager.getSubscription();
  if (existing) return toWebPushSubscription(existing);
  const created = await registration.pushManager.subscribe({
    userVisibleOnly: true,
    applicationServerKey: urlBase64ToUint8Array(vapidPublicKey),
  });
  return toWebPushSubscription(created);
}

/** Unsubscribes. Resolves with the removed subscription's endpoint so the server can drop it, or null if none existed. */
export async function unsubscribe(registration: Pick<ServiceWorkerRegistration, "pushManager">): Promise<string | null> {
  const existing = await registration.pushManager.getSubscription();
  if (!existing) return null;
  const { endpoint } = existing;
  await existing.unsubscribe();
  return endpoint;
}
