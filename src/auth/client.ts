import { claimsAreBound, decodeClaims, isRecord, isTokenString } from "./jwt.js";
import { challengeFromVerifier, randomBase64Url } from "./pkce.js";
import {
  AccountAuthError,
  type AccountAuthErrorCategory,
  type AccountClient,
  type AccountClientOptions,
  type AccountRuntime,
  type AccountSession,
  type HandleRedirectResult,
} from "./types.js";

export const DEFAULT_PORTAL_ORIGIN = "https://account.fawxzzy.com";
export const PENDING_TTL_MS = 300_000;
export const TOKEN_TIMEOUT_MS = 10_000;
export const REFRESH_SKEW_SECONDS = 60;

const MAX_BODY_BYTES = 16_384;
const STATE_LENGTH = 43;
const CALLBACK_KEYS = ["code", "state", "error", "error_description"] as const;

interface PendingRecord {
  v: 1;
  verifier: string;
  state: string;
  returnPath: string;
  createdAt: number;
}

type RefreshOutcome =
  | { kind: "ok"; session: AccountSession }
  | { kind: "revoked" }
  | { kind: "transient" };

function resolveRuntime(overrides: Partial<AccountRuntime> | undefined): AccountRuntime {
  const hasWindow = typeof window !== "undefined";
  const globalNavigator = typeof navigator === "undefined" ? undefined : navigator;
  const missing = (name: string) => () => {
    throw new AccountAuthError("storage_unavailable", `${name} is not available in this environment`);
  };
  const unavailableStorage = {
    getItem: missing("storage"),
    setItem: missing("storage"),
    removeItem: missing("storage"),
  };
  return {
    fetch: overrides?.fetch ?? ((input, init) => globalThis.fetch(input, init)),
    crypto: overrides?.crypto ?? globalThis.crypto,
    storage: overrides?.storage ?? (hasWindow ? window.localStorage : unavailableStorage),
    sessionStorage: overrides?.sessionStorage ?? (hasWindow ? window.sessionStorage : unavailableStorage),
    location: overrides?.location ?? (hasWindow ? window.location : (missing("location") as never)),
    history: overrides?.history ?? (hasWindow ? window.history : (missing("history") as never)),
    now: overrides?.now ?? Date.now,
    locks: overrides?.locks !== undefined ? overrides.locks : ((globalNavigator?.locks as never) ?? null),
    events: overrides?.events !== undefined ? overrides.events : hasWindow ? (window as never) : null,
  };
}

/** Only same-origin absolute paths survive; anything else falls back to "/". */
export function normalizeReturnPath(path: string | undefined): string {
  if (typeof path !== "string" || path.length === 0 || path.length > 2_048) return "/";
  if (!path.startsWith("/") || path.startsWith("//") || path.includes("\\")) return "/";
  // eslint-disable-next-line no-control-regex
  if (/[\u0000-\u001f\u007f]/.test(path)) return "/";
  return path;
}

async function readBoundedJson(response: Response): Promise<Record<string, unknown> | null> {
  if (!response.headers.get("content-type")?.toLowerCase().includes("application/json")) return null;
  try {
    let text: string;
    if (response.body) {
      const reader = response.body.getReader();
      const chunks: Uint8Array[] = [];
      let size = 0;
      try {
        for (;;) {
          const { value, done } = await reader.read();
          if (done) break;
          size += value.byteLength;
          if (size > MAX_BODY_BYTES) {
            await reader.cancel();
            return null;
          }
          chunks.push(value);
        }
      } finally {
        reader.releaseLock();
      }
      const bytes = new Uint8Array(size);
      let offset = 0;
      for (const chunk of chunks) {
        bytes.set(chunk, offset);
        offset += chunk.byteLength;
      }
      text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
    } else {
      text = await response.text();
      if (text.length > MAX_BODY_BYTES) return null;
    }
    const value: unknown = JSON.parse(text);
    return isRecord(value) ? value : null;
  } catch {
    return null;
  }
}

function isAccountSession(value: unknown): value is AccountSession {
  if (!isRecord(value)) return false;
  const user = value.user;
  return (
    isTokenString(value.accessToken) &&
    isTokenString(value.refreshToken) &&
    typeof value.expiresAt === "number" &&
    Number.isSafeInteger(value.expiresAt) &&
    isRecord(user) &&
    typeof user.id === "string" &&
    user.id.length > 0 &&
    (user.email === null || typeof user.email === "string")
  );
}

export function createAccountClient(options: AccountClientOptions): AccountClient {
  const { appId, clientId, redirectUri } = options;
  if (!appId || !clientId || !redirectUri || !options.supabaseUrl) {
    throw new TypeError("createAccountClient requires appId, clientId, redirectUri and supabaseUrl");
  }
  const supabaseUrl = options.supabaseUrl.replace(/\/+$/, "");
  const issuer = `${supabaseUrl}/auth/v1`;
  const authorizeUrl = `${issuer}/oauth/authorize`;
  const tokenUrl = `${issuer}/oauth/token`;
  const storageKey = options.storageKey ?? `fawxzzy.${appId}.auth.v1`;
  const pendingKey = `${storageKey}.pending`;
  const portalOrigin = (options.portalOrigin ?? DEFAULT_PORTAL_ORIGIN).replace(/\/+$/, "");
  const scope = options.scope ?? "email";
  const redirect = new URL(redirectUri);
  const runtime = resolveRuntime(options.runtime);
  const listeners = new Set<(session: AccountSession | null) => void>();

  let refreshInFlight: Promise<RefreshOutcome> | null = null;
  let redirectInFlight: Promise<HandleRedirectResult> | null = null;
  let storageListener: ((event: { key: string | null }) => void) | null = null;

  const nowSeconds = () => Math.floor(runtime.now() / 1_000);

  function readSession(): AccountSession | null {
    try {
      const raw = runtime.storage.getItem(storageKey);
      if (raw === null) return null;
      const value: unknown = JSON.parse(raw);
      return isAccountSession(value) ? value : null;
    } catch {
      return null;
    }
  }

  function emit(session: AccountSession | null): void {
    for (const listener of [...listeners]) {
      try {
        listener(session);
      } catch {
        // A faulty subscriber must not break the others.
      }
    }
  }

  function writeSession(session: AccountSession): void {
    try {
      runtime.storage.setItem(storageKey, JSON.stringify(session));
    } catch {
      throw new AccountAuthError("storage_unavailable");
    }
    if (runtime.storage.getItem(storageKey) === null) throw new AccountAuthError("storage_unavailable");
  }

  function clearSession(): void {
    try {
      runtime.storage.removeItem(storageKey);
    } catch {
      // Nothing more to do; callers treat the session as gone.
    }
  }

  function clearPending(): void {
    try {
      runtime.sessionStorage.removeItem(pendingKey);
    } catch {
      // Ignore: the pending record also expires on its own.
    }
  }

  function readPending(): PendingRecord | null {
    try {
      const raw = runtime.sessionStorage.getItem(pendingKey);
      if (raw === null) return null;
      const value: unknown = JSON.parse(raw);
      if (
        !isRecord(value) ||
        value.v !== 1 ||
        typeof value.verifier !== "string" ||
        value.verifier.length < 43 ||
        value.verifier.length > 128 ||
        typeof value.state !== "string" ||
        value.state.length !== STATE_LENGTH ||
        typeof value.returnPath !== "string" ||
        typeof value.createdAt !== "number"
      ) {
        return null;
      }
      return value as unknown as PendingRecord;
    } catch {
      return null;
    }
  }

  async function postToken(body: URLSearchParams): Promise<Response | null> {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), TOKEN_TIMEOUT_MS);
    try {
      return await runtime.fetch(tokenUrl, {
        method: "POST",
        headers: { "content-type": "application/x-www-form-urlencoded" },
        body,
        cache: "no-store",
        credentials: "omit",
        mode: "cors",
        redirect: "error",
        referrerPolicy: "no-referrer",
        signal: controller.signal,
      });
    } catch {
      return null;
    } finally {
      clearTimeout(timeout);
    }
  }

  /** Validates a token endpoint body and turns it into a session bound to this issuer and client. */
  function sessionFromTokenBody(body: Record<string, unknown> | null, fallbackRefresh?: string): AccountSession | null {
    if (!body) return null;
    const refreshToken = body.refresh_token ?? fallbackRefresh;
    const claims = decodeClaims(body.access_token);
    if (
      !claims ||
      !isTokenString(body.access_token) ||
      !isTokenString(refreshToken) ||
      typeof body.token_type !== "string" ||
      body.token_type.toLowerCase() !== "bearer" ||
      !Number.isSafeInteger(body.expires_in) ||
      Number(body.expires_in) <= 0 ||
      !claimsAreBound(claims, { issuer, clientId, nowSeconds: nowSeconds() })
    ) {
      return null;
    }
    return {
      accessToken: body.access_token,
      refreshToken,
      expiresAt: claims.exp as number,
      user: { id: claims.sub as string, email: typeof claims.email === "string" ? claims.email : null },
    };
  }

  async function runExclusive<T>(task: () => Promise<T>, onTimeout: T): Promise<T> {
    if (!runtime.locks) return task();
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), TOKEN_TIMEOUT_MS);
    try {
      return await runtime.locks.request(`lock:${storageKey}`, { signal: controller.signal }, async () => {
        clearTimeout(timeout);
        return task();
      });
    } catch (error) {
      if (isRecord(error) && error.name === "AbortError") return onTimeout;
      throw error;
    } finally {
      clearTimeout(timeout);
    }
  }

  async function refreshOnce(): Promise<RefreshOutcome> {
    return runExclusive<RefreshOutcome>(async () => {
      const current = readSession();
      if (!current) return { kind: "revoked" };
      // Another tab may have refreshed while we waited for the lock.
      if (current.expiresAt - nowSeconds() > REFRESH_SKEW_SECONDS) return { kind: "ok", session: current };

      const response = await postToken(
        new URLSearchParams({
          grant_type: "refresh_token",
          client_id: clientId,
          refresh_token: current.refreshToken,
        }),
      );
      if (response === null) return { kind: "transient" };
      if (!response.ok) {
        const transient =
          response.status === 408 || response.status === 409 || response.status === 429 || response.status >= 500;
        if (transient) return { kind: "transient" };
        // The refresh token is dead; keep nothing that looks signed in.
        clearSession();
        emit(null);
        return { kind: "revoked" };
      }
      const next = sessionFromTokenBody(await readBoundedJson(response), current.refreshToken);
      if (!next || next.user.id !== current.user.id) return { kind: "transient" };
      // A sign-out or sign-in elsewhere while the request was in flight wins.
      const latest = readSession();
      if (!latest || latest.refreshToken !== current.refreshToken) return { kind: "transient" };
      writeSession(next);
      emit(next);
      return { kind: "ok", session: next };
    }, { kind: "transient" });
  }

  function refresh(): Promise<RefreshOutcome> {
    refreshInFlight ??= refreshOnce().finally(() => {
      refreshInFlight = null;
    });
    return refreshInFlight;
  }

  async function completeRedirect(): Promise<HandleRedirectResult> {
    const { location, history } = runtime;
    const query = new URLSearchParams(location.search);
    const fragment = new URLSearchParams(location.hash.replace(/^#/, ""));
    const requested = CALLBACK_KEYS.some((key) => query.has(key) || fragment.has(key));
    if (!requested) return { status: "none" };

    const codes = query.getAll("code");
    const states = query.getAll("state");
    const errors = query.getAll("error");
    const fragmentLeak = CALLBACK_KEYS.some((key) => fragment.has(key));
    const malformed =
      location.origin !== redirect.origin ||
      location.pathname !== redirect.pathname ||
      fragmentLeak ||
      codes.length > 1 ||
      states.length !== 1 ||
      errors.length > 1 ||
      (codes.length === 1) === (errors.length === 1);
    const code = codes.length === 1 ? (codes[0] ?? null) : null;
    const state = states.length === 1 ? (states[0] ?? null) : null;

    // Scrub the URL before any await so a reload or a second call never replays the code.
    for (const key of CALLBACK_KEYS) {
      query.delete(key);
      fragment.delete(key);
    }
    const search = query.toString();
    const hash = fragment.toString();
    history.replaceState(null, "", `${location.pathname}${search ? `?${search}` : ""}${hash ? `#${hash}` : ""}`);

    const fail = (category: AccountAuthErrorCategory): HandleRedirectResult => {
      clearPending();
      return { status: "failed", category };
    };

    if (malformed) return fail("callback_malformed");
    const pending = readPending();
    if (!pending || pending.state !== state) return fail("state_mismatch");
    if (runtime.now() - pending.createdAt > PENDING_TTL_MS || pending.createdAt > runtime.now() + 60_000) {
      return fail("pending_expired");
    }
    // The pending record is single use.
    clearPending();
    if (errors.length === 1 || code === null) return { status: "failed", category: "callback_rejected" };

    const response = await postToken(
      new URLSearchParams({
        grant_type: "authorization_code",
        client_id: clientId,
        code,
        code_verifier: pending.verifier,
        redirect_uri: redirectUri,
      }),
    );
    if (response === null || !response.ok) return { status: "failed", category: "exchange_failed" };
    const session = sessionFromTokenBody(await readBoundedJson(response));
    if (!session) return { status: "failed", category: "exchange_failed" };
    try {
      writeSession(session);
    } catch {
      return { status: "failed", category: "storage_unavailable" };
    }
    emit(session);
    return { status: "signed-in", session, returnPath: normalizeReturnPath(pending.returnPath) };
  }

  function onStorageEvent(event: { key: string | null }): void {
    if (event.key === storageKey || event.key === null) emit(readSession());
  }

  return {
    async signIn(returnPath) {
      let pendingWritten = false;
      try {
        const verifier = randomBase64Url(runtime.crypto, 32);
        const state = randomBase64Url(runtime.crypto, 32);
        const challenge = await challengeFromVerifier(verifier, runtime.crypto);
        const pending: PendingRecord = {
          v: 1,
          verifier,
          state,
          returnPath: normalizeReturnPath(returnPath),
          createdAt: runtime.now(),
        };
        try {
          runtime.sessionStorage.setItem(pendingKey, JSON.stringify(pending));
          pendingWritten = true;
          if (runtime.sessionStorage.getItem(pendingKey) === null) throw new Error("unreadable");
        } catch {
          throw new AccountAuthError("storage_unavailable");
        }
        const url = new URL(authorizeUrl);
        url.searchParams.set("response_type", "code");
        url.searchParams.set("client_id", clientId);
        url.searchParams.set("redirect_uri", redirectUri);
        url.searchParams.set("scope", scope);
        url.searchParams.set("code_challenge", challenge);
        url.searchParams.set("code_challenge_method", "S256");
        url.searchParams.set("state", state);
        runtime.location.assign(url.toString());
      } catch (error) {
        if (pendingWritten) clearPending();
        throw error instanceof AccountAuthError ? error : new AccountAuthError("authorization_unavailable");
      }
    },

    handleRedirect() {
      redirectInFlight ??= completeRedirect().finally(() => {
        redirectInFlight = null;
      });
      return redirectInFlight;
    },

    getSession: readSession,

    async getAccessToken() {
      const session = readSession();
      if (!session) return null;
      if (session.expiresAt - nowSeconds() > REFRESH_SKEW_SECONDS) return session.accessToken;
      const outcome = await refresh();
      if (outcome.kind === "ok") return outcome.session.accessToken;
      if (outcome.kind === "revoked") return null;
      // Transient failure: the stored token is still good until it actually expires. Re-read it, because
      // a sign-out (or a sign-in in another tab) may have happened while the refresh was in flight.
      const latest = readSession();
      return latest && latest.expiresAt > nowSeconds() ? latest.accessToken : null;
    },

    onChange(callback) {
      listeners.add(callback);
      if (!storageListener && runtime.events) {
        storageListener = onStorageEvent;
        runtime.events.addEventListener("storage", storageListener);
      }
      return () => {
        listeners.delete(callback);
        if (listeners.size === 0 && storageListener && runtime.events) {
          runtime.events.removeEventListener("storage", storageListener);
          storageListener = null;
        }
      };
    },

    async signOut() {
      clearSession();
      clearPending();
      emit(null);
    },

    getPortalUrl(route = "account") {
      const url = new URL(`/${route}`, portalOrigin);
      if (route === "reset-password") url.searchParams.set("recovery", "1");
      url.searchParams.set("app", appId);
      url.searchParams.set("returnTo", redirectUri);
      return url.toString();
    },
  };
}
