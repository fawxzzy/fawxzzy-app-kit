import { createHash } from "node:crypto";
import { describe, expect, it, vi } from "vitest";
import { AccountAuthError, createAccountClient } from "../src/auth/index.js";
import type { AccountSession } from "../src/auth/index.js";
import {
  createEnv,
  jsonResponse,
  NOW_MS,
  REDIRECT_URI,
  seedSession,
  tokenBody,
} from "./helpers/auth-env.js";
import { CLIENT_ID, makeJwt, USER_ID } from "./helpers/jwt.js";

type Env = ReturnType<typeof createEnv>;

const STORAGE_KEY = "fawxzzy.finance.auth.v1";
const PENDING_KEY = `${STORAGE_KEY}.pending`;
const TOKEN_URL = "https://proj.supabase.co/auth/v1/oauth/token";
const OTHER_USER_ID = "bbbbbbbb-bbbb-4ccc-8ddd-eeeeeeeeeeee";

function sentBody(env: Env, index = 0): Record<string, string> {
  const init = env.fetchMock.mock.calls[index]?.[1];
  return Object.fromEntries(init?.body as URLSearchParams);
}

function pendingRecord(env: Env): { verifier: string; state: string; returnPath: string; createdAt: number } {
  return JSON.parse(env.sessionStorage.getItem(PENDING_KEY) ?? "null");
}

function storedSession(env: Env): AccountSession {
  return JSON.parse(env.storage.getItem(STORAGE_KEY) ?? "null");
}

async function beginSignIn(env: Env, returnPath?: string) {
  await env.client.signIn(returnPath);
  const pending = pendingRecord(env);
  return { state: pending.state, verifier: pending.verifier };
}

function land(env: Env, search: string, hash = "") {
  env.location.search = search;
  env.location.hash = hash;
}

describe("signIn", () => {
  it("redirects to the authorize endpoint with PKCE parameters and stores the pending record", async () => {
    const env = createEnv();
    await env.client.signIn("/budget?tab=1");

    expect(env.location.assign).toHaveBeenCalledTimes(1);
    const url = new URL(env.location.assign.mock.calls[0]?.[0] as string);
    const pending = pendingRecord(env);
    expect(`${url.origin}${url.pathname}`).toBe("https://proj.supabase.co/auth/v1/oauth/authorize");
    expect(Object.fromEntries(url.searchParams)).toEqual({
      response_type: "code",
      client_id: CLIENT_ID,
      redirect_uri: REDIRECT_URI,
      scope: "email",
      code_challenge: createHash("sha256").update(pending.verifier).digest("base64url"),
      code_challenge_method: "S256",
      state: pending.state,
    });
    expect(pending.verifier).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(pending.state).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(pending.returnPath).toBe("/budget?tab=1");
    expect(pending.createdAt).toBe(NOW_MS);
  });

  it("uses the configured scope", async () => {
    const env = createEnv();
    const client = createAccountClient({ ...env.clientOptions, scope: "email profile" });
    await client.signIn();
    const url = new URL(env.location.assign.mock.calls[0]?.[0] as string);
    expect(url.searchParams.get("scope")).toBe("email profile");
  });

  it.each(["//evil.example/path", "https://evil.example/", "/a\\b", "relative", "/line\nbreak"])(
    "falls back to / for the unsafe return path %j",
    async (returnPath) => {
      const env = createEnv();
      await env.client.signIn(returnPath);
      expect(pendingRecord(env).returnPath).toBe("/");
    },
  );

  it("throws storage_unavailable and does not redirect when sessionStorage rejects writes", async () => {
    const env = createEnv();
    vi.spyOn(env.sessionStorage, "setItem").mockImplementation(() => {
      throw new Error("quota");
    });
    await expect(env.client.signIn()).rejects.toMatchObject({
      name: "AccountAuthError",
      category: "storage_unavailable",
    });
    expect(env.location.assign).not.toHaveBeenCalled();
  });

  it("throws storage_unavailable when the pending record cannot be read back", async () => {
    const env = createEnv();
    vi.spyOn(env.sessionStorage, "setItem").mockImplementation(() => undefined);
    await expect(env.client.signIn()).rejects.toMatchObject({ category: "storage_unavailable" });
    expect(env.location.assign).not.toHaveBeenCalled();
  });

  it("clears the pending record and throws authorization_unavailable when the redirect fails", async () => {
    const env = createEnv();
    env.location.assign.mockImplementation(() => {
      throw new Error("blocked");
    });
    await expect(env.client.signIn()).rejects.toMatchObject({ category: "authorization_unavailable" });
    expect(env.sessionStorage.getItem(PENDING_KEY)).toBeNull();
  });

  it("rejects incomplete options", () => {
    const env = createEnv();
    expect(() => createAccountClient({ ...env.clientOptions, clientId: "" })).toThrow(TypeError);
  });

  it("exposes AccountAuthError with its category", () => {
    const error = new AccountAuthError("state_mismatch");
    expect(error).toBeInstanceOf(Error);
    expect(error.category).toBe("state_mismatch");
    expect(error.message).toBe("state_mismatch");
  });
});

describe("handleRedirect", () => {
  it("returns none when the URL carries no callback parameters", async () => {
    const env = createEnv();
    land(env, "?foo=1");
    expect(await env.client.handleRedirect()).toEqual({ status: "none" });
    expect(env.fetchMock).not.toHaveBeenCalled();
    expect(env.history.replaceState).not.toHaveBeenCalled();
  });

  it("exchanges the code, stores the session, scrubs the URL and notifies subscribers", async () => {
    const env = createEnv();
    const { state, verifier } = await beginSignIn(env, "/budget");
    const seen: Array<AccountSession | null> = [];
    env.client.onChange((session) => seen.push(session));
    land(env, `?foo=1&code=auth-code&state=${state}`);

    const result = await env.client.handleRedirect();

    expect(env.fetchMock).toHaveBeenCalledTimes(1);
    expect(env.fetchMock.mock.calls[0]?.[0]).toBe(TOKEN_URL);
    expect(env.fetchMock.mock.calls[0]?.[1]?.method).toBe("POST");
    expect(sentBody(env)).toEqual({
      grant_type: "authorization_code",
      client_id: CLIENT_ID,
      code: "auth-code",
      code_verifier: verifier,
      redirect_uri: REDIRECT_URI,
    });
    const expected = {
      accessToken: makeJwt(),
      refreshToken: "refresh-new",
      expiresAt: NOW_MS / 1_000 + 3_600,
      user: { id: USER_ID, email: "zac@example.com" },
    };
    expect(result).toEqual({ status: "signed-in", session: expected, returnPath: "/budget" });
    expect(storedSession(env)).toEqual(expected);
    expect(env.client.getSession()).toEqual(expected);
    expect(seen).toEqual([expected]);
    expect(env.location.search).toBe("?foo=1");
    expect(env.history.replaceState).toHaveBeenCalledWith(null, "", "/?foo=1");
    expect(env.sessionStorage.getItem(PENDING_KEY)).toBeNull();
  });

  it("returns none when called again after a completed callback", async () => {
    const env = createEnv();
    const { state } = await beginSignIn(env);
    land(env, `?code=c&state=${state}`);
    await env.client.handleRedirect();
    expect(await env.client.handleRedirect()).toEqual({ status: "none" });
    expect(env.fetchMock).toHaveBeenCalledTimes(1);
  });

  it("shares one token exchange between concurrent calls", async () => {
    const env = createEnv();
    const { state } = await beginSignIn(env);
    land(env, `?code=c&state=${state}`);
    const [first, second] = await Promise.all([env.client.handleRedirect(), env.client.handleRedirect()]);
    expect(env.fetchMock).toHaveBeenCalledTimes(1);
    expect(first).toEqual(second);
    expect(first.status).toBe("signed-in");
  });

  it("fails with state_mismatch for a wrong state and never calls the token endpoint", async () => {
    const env = createEnv();
    await beginSignIn(env);
    land(env, "?code=c&state=not-the-state");
    expect(await env.client.handleRedirect()).toEqual({ status: "failed", category: "state_mismatch" });
    expect(env.fetchMock).not.toHaveBeenCalled();
    expect(env.sessionStorage.getItem(PENDING_KEY)).toBeNull();
    expect(env.storage.getItem(STORAGE_KEY)).toBeNull();
  });

  it("fails with state_mismatch when no sign-in is pending", async () => {
    const env = createEnv();
    land(env, "?code=c&state=whatever");
    expect(await env.client.handleRedirect()).toEqual({ status: "failed", category: "state_mismatch" });
    expect(env.fetchMock).not.toHaveBeenCalled();
  });

  it("fails with callback_rejected when the provider returns an error", async () => {
    const env = createEnv();
    const { state } = await beginSignIn(env);
    land(env, `?error=access_denied&state=${state}`);
    expect(await env.client.handleRedirect()).toEqual({ status: "failed", category: "callback_rejected" });
    expect(env.fetchMock).not.toHaveBeenCalled();
    expect(env.sessionStorage.getItem(PENDING_KEY)).toBeNull();
    expect(env.location.search).toBe("");
  });

  it("fails with pending_expired after the pending window", async () => {
    const env = createEnv();
    const { state } = await beginSignIn(env);
    env.clock.ms += 300_001;
    land(env, `?code=c&state=${state}`);
    expect(await env.client.handleRedirect()).toEqual({ status: "failed", category: "pending_expired" });
    expect(env.fetchMock).not.toHaveBeenCalled();
  });

  it("accepts a callback exactly at the end of the pending window", async () => {
    const env = createEnv();
    const { state } = await beginSignIn(env);
    env.clock.ms += 300_000;
    land(env, `?code=c&state=${state}`);
    const result = await env.client.handleRedirect();
    expect(result.status).toBe("signed-in");
    expect(env.fetchMock).toHaveBeenCalledTimes(1);
  });

  it("fails with callback_malformed for a duplicated code", async () => {
    const env = createEnv();
    const { state } = await beginSignIn(env);
    land(env, `?code=a&code=b&state=${state}`);
    expect(await env.client.handleRedirect()).toEqual({ status: "failed", category: "callback_malformed" });
    expect(env.fetchMock).not.toHaveBeenCalled();
  });

  it("fails with callback_malformed when code and error are both present", async () => {
    const env = createEnv();
    const { state } = await beginSignIn(env);
    land(env, `?code=a&error=x&state=${state}`);
    expect(await env.client.handleRedirect()).toEqual({ status: "failed", category: "callback_malformed" });
  });

  it("fails with callback_malformed when the callback arrives on another path", async () => {
    const env = createEnv();
    const { state } = await beginSignIn(env);
    env.location.pathname = "/other";
    land(env, `?code=c&state=${state}`);
    expect(await env.client.handleRedirect()).toEqual({ status: "failed", category: "callback_malformed" });
    expect(env.fetchMock).not.toHaveBeenCalled();
  });

  it("fails with callback_malformed when callback values leak into the fragment", async () => {
    const env = createEnv();
    const { state } = await beginSignIn(env);
    land(env, `?code=c&state=${state}`, "#access_token=x&code=y");
    expect(await env.client.handleRedirect()).toEqual({ status: "failed", category: "callback_malformed" });
    expect(env.location.hash).toBe("#access_token=x");
  });

  it("fails with exchange_failed when the token endpoint rejects the code", async () => {
    const env = createEnv({ fetchImpl: async () => jsonResponse({ error: "invalid_grant" }, 400) });
    const { state } = await beginSignIn(env);
    land(env, `?code=c&state=${state}`);
    expect(await env.client.handleRedirect()).toEqual({ status: "failed", category: "exchange_failed" });
    expect(env.storage.getItem(STORAGE_KEY)).toBeNull();
    expect(env.sessionStorage.getItem(PENDING_KEY)).toBeNull();
  });

  it("fails with exchange_failed when the network request throws", async () => {
    const env = createEnv({
      fetchImpl: async () => {
        throw new TypeError("offline");
      },
    });
    const { state } = await beginSignIn(env);
    land(env, `?code=c&state=${state}`);
    expect(await env.client.handleRedirect()).toEqual({ status: "failed", category: "exchange_failed" });
  });

  it.each([
    ["a token for another client", { client_id: "99999999-2222-4333-8444-555555555555" }],
    ["a token from another issuer", { iss: "https://evil.example/auth/v1" }],
    ["a token for the anon role", { role: "anon" }],
    ["an already expired token", { exp: NOW_MS / 1_000 - 1 }],
    ["a token without a session id", { session_id: "nope" }],
  ])("rejects %s", async (_label, claims) => {
    const env = createEnv({ fetchImpl: async () => jsonResponse(tokenBody({}, claims)) });
    const { state } = await beginSignIn(env);
    land(env, `?code=c&state=${state}`);
    expect(await env.client.handleRedirect()).toEqual({ status: "failed", category: "exchange_failed" });
    expect(env.storage.getItem(STORAGE_KEY)).toBeNull();
  });

  it.each([
    ["a non-bearer token type", { token_type: "mac" }],
    ["a zero lifetime", { expires_in: 0 }],
    ["a missing refresh token", { refresh_token: undefined }],
  ])("rejects a response with %s", async (_label, overrides) => {
    const env = createEnv({ fetchImpl: async () => jsonResponse(tokenBody(overrides)) });
    const { state } = await beginSignIn(env);
    land(env, `?code=c&state=${state}`);
    expect(await env.client.handleRedirect()).toEqual({ status: "failed", category: "exchange_failed" });
  });

  it("rejects a token response that is not JSON", async () => {
    const env = createEnv({
      fetchImpl: async () => new Response("<html></html>", { status: 200, headers: { "content-type": "text/html" } }),
    });
    const { state } = await beginSignIn(env);
    land(env, `?code=c&state=${state}`);
    expect(await env.client.handleRedirect()).toEqual({ status: "failed", category: "exchange_failed" });
  });

  it("rejects an oversized token response", async () => {
    const env = createEnv({
      fetchImpl: async () => jsonResponse({ ...tokenBody(), padding: "x".repeat(20_000) }),
    });
    const { state } = await beginSignIn(env);
    land(env, `?code=c&state=${state}`);
    expect(await env.client.handleRedirect()).toEqual({ status: "failed", category: "exchange_failed" });
  });

  it("fails with storage_unavailable when the session cannot be stored", async () => {
    const env = createEnv();
    const { state } = await beginSignIn(env);
    vi.spyOn(env.storage, "setItem").mockImplementation(() => {
      throw new Error("quota");
    });
    land(env, `?code=c&state=${state}`);
    expect(await env.client.handleRedirect()).toEqual({ status: "failed", category: "storage_unavailable" });
  });

  it("keeps only a safe return path", async () => {
    const env = createEnv();
    const { state } = await beginSignIn(env, "/ok");
    const record = pendingRecord(env);
    env.sessionStorage.setItem(PENDING_KEY, JSON.stringify({ ...record, returnPath: "//evil.example" }));
    land(env, `?code=c&state=${state}`);
    const result = await env.client.handleRedirect();
    expect(result).toMatchObject({ status: "signed-in", returnPath: "/" });
  });
});

describe("getAccessToken", () => {
  it("returns null without a session", async () => {
    const env = createEnv();
    expect(await env.client.getAccessToken()).toBeNull();
    expect(env.fetchMock).not.toHaveBeenCalled();
  });

  it("returns a fresh token without a network call", async () => {
    const env = createEnv();
    const session = seedSession(env, 3_600);
    expect(await env.client.getAccessToken()).toBe(session.accessToken);
    expect(env.fetchMock).not.toHaveBeenCalled();
  });

  it("refreshes inside the 60 second window and stores the rotated session", async () => {
    const env = createEnv();
    seedSession(env, 60);
    const seen: Array<AccountSession | null> = [];
    env.client.onChange((session) => seen.push(session));

    const token = await env.client.getAccessToken();

    expect(sentBody(env)).toEqual({
      grant_type: "refresh_token",
      client_id: CLIENT_ID,
      refresh_token: "refresh-old",
    });
    expect(env.fetchMock.mock.calls[0]?.[0]).toBe(TOKEN_URL);
    const stored = storedSession(env);
    expect(token).toBe(stored.accessToken);
    expect(stored.accessToken).toBe(makeJwt());
    expect(stored.refreshToken).toBe("refresh-new");
    expect(stored.expiresAt).toBe(NOW_MS / 1_000 + 3_600);
    expect(stored.user).toEqual({ id: USER_ID, email: "zac@example.com" });
    expect(seen).toEqual([stored]);
  });

  it("does not refresh at 61 seconds remaining", async () => {
    const env = createEnv();
    const session = seedSession(env, 61);
    expect(await env.client.getAccessToken()).toBe(session.accessToken);
    expect(env.fetchMock).not.toHaveBeenCalled();
  });

  it("keeps the old refresh token when the server does not rotate it", async () => {
    const env = createEnv({ fetchImpl: async () => jsonResponse(tokenBody({ refresh_token: undefined })) });
    seedSession(env, 10);
    await env.client.getAccessToken();
    expect(storedSession(env).refreshToken).toBe("refresh-old");
  });

  it("shares one refresh request between concurrent callers", async () => {
    const env = createEnv();
    seedSession(env, 10);
    const tokens = await Promise.all([env.client.getAccessToken(), env.client.getAccessToken()]);
    expect(env.fetchMock).toHaveBeenCalledTimes(1);
    expect(tokens[0]).toBe(tokens[1]);
    expect(tokens[0]).toBe(storedSession(env).accessToken);
  });

  it("works when detached from the client, as supabase-js accessToken needs", async () => {
    const env = createEnv();
    const session = seedSession(env, 3_600);
    const { getAccessToken } = env.client;
    expect(await getAccessToken()).toBe(session.accessToken);
  });

  it("clears the session, returns null and notifies when the refresh token is revoked", async () => {
    const env = createEnv({ fetchImpl: async () => jsonResponse({ error: "invalid_grant" }, 400) });
    seedSession(env, 10);
    const seen: Array<AccountSession | null> = [];
    env.client.onChange((session) => seen.push(session));
    expect(await env.client.getAccessToken()).toBeNull();
    expect(env.storage.getItem(STORAGE_KEY)).toBeNull();
    expect(seen).toEqual([null]);
  });

  it("keeps the session on a server error and serves the still valid token", async () => {
    const env = createEnv({ fetchImpl: async () => jsonResponse({ error: "unavailable" }, 503) });
    const session = seedSession(env, 10);
    expect(await env.client.getAccessToken()).toBe(session.accessToken);
    expect(storedSession(env).refreshToken).toBe("refresh-old");
  });

  it("returns null on a server error once the token has expired, but keeps the session", async () => {
    const env = createEnv({ fetchImpl: async () => jsonResponse({ error: "unavailable" }, 503) });
    seedSession(env, -5);
    expect(await env.client.getAccessToken()).toBeNull();
    expect(storedSession(env).refreshToken).toBe("refresh-old");
  });

  it("treats a rejected fetch as transient", async () => {
    const env = createEnv({
      fetchImpl: async () => {
        throw new TypeError("offline");
      },
    });
    const session = seedSession(env, 10);
    expect(await env.client.getAccessToken()).toBe(session.accessToken);
    expect(storedSession(env).refreshToken).toBe("refresh-old");
  });

  it("does not store a refreshed token that belongs to a different user", async () => {
    const env = createEnv({ fetchImpl: async () => jsonResponse(tokenBody({}, { sub: OTHER_USER_ID })) });
    const session = seedSession(env, 10);
    expect(await env.client.getAccessToken()).toBe(session.accessToken);
    expect(storedSession(env).user.id).toBe(USER_ID);
    expect(storedSession(env).refreshToken).toBe("refresh-old");
  });

  it("does not overwrite a session that changed while the refresh was in flight", async () => {
    let release: () => void = () => undefined;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const env = createEnv({
      fetchImpl: async () => {
        await gate;
        return jsonResponse(tokenBody());
      },
    });
    seedSession(env, 10);
    const pending = env.client.getAccessToken();
    await vi.waitFor(() => expect(env.fetchMock).toHaveBeenCalledTimes(1));
    await env.client.signOut();
    release();
    expect(await pending).toBeNull();
    expect(env.storage.getItem(STORAGE_KEY)).toBeNull();
  });

  it("refreshes inside a Web Lock named after the storage key", async () => {
    const names: string[] = [];
    const locks = {
      request: async <T>(name: string, _options: { signal?: AbortSignal }, callback: () => Promise<T>) => {
        names.push(name);
        return callback();
      },
    };
    const env = createEnv({ locks });
    seedSession(env, 10);
    await env.client.getAccessToken();
    expect(names).toEqual([`lock:${STORAGE_KEY}`]);
    expect(env.fetchMock).toHaveBeenCalledTimes(1);
  });

  it("skips the refresh when another tab already refreshed while waiting for the lock", async () => {
    const env = createEnv();
    const fresh = seedSession(env, 3_600);
    const stale = { ...fresh, expiresAt: NOW_MS / 1_000 + 10 };
    const locks = {
      request: async <T>(_name: string, _options: { signal?: AbortSignal }, callback: () => Promise<T>) => {
        env.storage.setItem(STORAGE_KEY, JSON.stringify(fresh));
        return callback();
      },
    };
    env.storage.setItem(STORAGE_KEY, JSON.stringify(stale));
    const client = createAccountClient({ ...env.clientOptions, runtime: { ...env.clientOptions.runtime, locks } });
    expect(await client.getAccessToken()).toBe(fresh.accessToken);
    expect(env.fetchMock).not.toHaveBeenCalled();
  });

  it("falls back to the current token when the lock wait is aborted", async () => {
    const locks = {
      request: async () => {
        throw new DOMException("aborted", "AbortError");
      },
    };
    const env = createEnv({ locks });
    const session = seedSession(env, 10);
    expect(await env.client.getAccessToken()).toBe(session.accessToken);
    expect(env.fetchMock).not.toHaveBeenCalled();
  });
});

describe("session storage", () => {
  it("reads a stored session back field by field", () => {
    const env = createEnv();
    const session = seedSession(env, 3_600);
    expect(env.client.getSession()).toEqual(session);
  });

  it("treats corrupt JSON as signed out", () => {
    const env = createEnv();
    env.storage.setItem(STORAGE_KEY, "{not json");
    expect(env.client.getSession()).toBeNull();
  });

  it("treats a malformed session shape as signed out", () => {
    const env = createEnv();
    env.storage.setItem(STORAGE_KEY, JSON.stringify({ accessToken: "a", refreshToken: "r", expiresAt: "soon" }));
    expect(env.client.getSession()).toBeNull();
  });

  it("uses a custom storage key", () => {
    const env = createEnv();
    seedSession(env, 3_600);
    const custom = createAccountClient({
      ...env.clientOptions,
      storageKey: "custom.key",
    });
    expect(custom.getSession()).toBeNull();
    env.storage.setItem("custom.key", env.storage.getItem(STORAGE_KEY) ?? "");
    expect(custom.getSession()?.user.id).toBe(USER_ID);
  });

  it("keeps sessions of different apps apart", () => {
    const env = createEnv();
    seedSession(env, 3_600);
    const mazer = createAccountClient({ ...env.clientOptions, appId: "mazer" });
    expect(mazer.getSession()).toBeNull();
    expect(env.client.getSession()?.user.id).toBe(USER_ID);
  });

  it("signOut clears the session and the pending record and notifies subscribers", async () => {
    const env = createEnv();
    seedSession(env, 3_600);
    await beginSignIn(env);
    const seen: Array<AccountSession | null> = [];
    env.client.onChange((session) => seen.push(session));

    await env.client.signOut();

    expect(env.storage.getItem(STORAGE_KEY)).toBeNull();
    expect(env.sessionStorage.getItem(PENDING_KEY)).toBeNull();
    expect(env.client.getSession()).toBeNull();
    expect(seen).toEqual([null]);
  });

  it("onChange unsubscribes and detaches the storage listener with the last subscriber", async () => {
    const env = createEnv();
    const first = vi.fn();
    const second = vi.fn();
    const offFirst = env.client.onChange(first);
    const offSecond = env.client.onChange(second);
    expect(env.events.addEventListener).toHaveBeenCalledTimes(1);

    offFirst();
    await env.client.signOut();
    expect(first).not.toHaveBeenCalled();
    expect(second).toHaveBeenCalledWith(null);
    expect(env.events.removeEventListener).not.toHaveBeenCalled();

    offSecond();
    expect(env.events.removeEventListener).toHaveBeenCalledTimes(1);
  });

  it("emits the current session when another tab changes the storage key", () => {
    const env = createEnv();
    const session = seedSession(env, 3_600);
    const seen: Array<AccountSession | null> = [];
    env.client.onChange((value) => seen.push(value));

    env.fireStorageEvent(STORAGE_KEY);
    env.fireStorageEvent(null);
    env.fireStorageEvent("unrelated.key");

    expect(seen).toEqual([session, session]);
  });

  it("isolates a throwing subscriber from the others", async () => {
    const env = createEnv();
    const survivor = vi.fn();
    env.client.onChange(() => {
      throw new Error("boom");
    });
    env.client.onChange(survivor);
    await env.client.signOut();
    expect(survivor).toHaveBeenCalledWith(null);
  });
});

describe("getPortalUrl", () => {
  it("links to the account page with the app and return target", () => {
    const env = createEnv();
    expect(env.client.getPortalUrl()).toBe(
      "https://account.fawxzzy.com/account?app=finance&returnTo=https%3A%2F%2Ffinance.fawxzzy.com%2F",
    );
  });

  it("marks reset-password links as recovery", () => {
    const env = createEnv();
    const url = new URL(env.client.getPortalUrl("reset-password"));
    expect(url.pathname).toBe("/reset-password");
    expect(url.searchParams.get("recovery")).toBe("1");
  });

  it("honours a custom portal origin and does not add recovery elsewhere", () => {
    const env = createEnv();
    const client = createAccountClient({ ...env.clientOptions, portalOrigin: "https://portal.example/" });
    const url = new URL(client.getPortalUrl("privacy"));
    expect(url.origin).toBe("https://portal.example");
    expect(url.pathname).toBe("/privacy");
    expect(url.searchParams.has("recovery")).toBe(false);
  });
});
