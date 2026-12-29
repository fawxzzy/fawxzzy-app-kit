import { webcrypto } from "node:crypto";
import { vi } from "vitest";
import { createAccountClient } from "../../src/auth/index.js";
import type { AccountClientOptions, AccountRuntime } from "../../src/auth/index.js";
import { CLIENT_ID, ISSUER, makeJwt } from "./jwt.js";
import { MemoryStorage } from "./storage.js";

export const NOW_MS = 1_800_000_000_000;
export const REDIRECT_URI = "https://finance.fawxzzy.com/";

export interface FakeLocation {
  origin: string;
  pathname: string;
  search: string;
  hash: string;
  assign: ReturnType<typeof vi.fn>;
}

export function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
}

export function tokenBody(overrides: Record<string, unknown> = {}, claims: Record<string, unknown> = {}) {
  return {
    access_token: makeJwt(claims),
    refresh_token: "refresh-new",
    token_type: "bearer",
    expires_in: 3_600,
    ...overrides,
  };
}

export function createEnv(options: { url?: string; fetchImpl?: typeof fetch; locks?: AccountRuntime["locks"] } = {}) {
  const url = new URL(options.url ?? REDIRECT_URI);
  const clock = { ms: NOW_MS };
  const storage = new MemoryStorage();
  const sessionStorage = new MemoryStorage();
  const location: FakeLocation = {
    origin: url.origin,
    pathname: url.pathname,
    search: url.search,
    hash: url.hash,
    assign: vi.fn(),
  };
  const history = {
    replaceState: vi.fn((_data: unknown, _unused: string, target?: string | URL | null) => {
      const next = new URL(String(target), url.origin);
      location.pathname = next.pathname;
      location.search = next.search;
      location.hash = next.hash;
    }),
  };
  const fetchMock = vi.fn<typeof fetch>(options.fetchImpl ?? (async () => jsonResponse(tokenBody())));
  const listeners = new Set<(event: { key: string | null }) => void>();
  const events = {
    addEventListener: vi.fn((_type: "storage", listener: (event: { key: string | null }) => void) => {
      listeners.add(listener);
    }),
    removeEventListener: vi.fn((_type: "storage", listener: (event: { key: string | null }) => void) => {
      listeners.delete(listener);
    }),
  };
  const runtime: Partial<AccountRuntime> = {
    fetch: fetchMock,
    crypto: webcrypto as unknown as Crypto,
    storage,
    sessionStorage,
    location,
    history,
    now: () => clock.ms,
    locks: options.locks ?? null,
    events,
  };
  const clientOptions: AccountClientOptions = {
    appId: "finance",
    clientId: CLIENT_ID,
    redirectUri: REDIRECT_URI,
    supabaseUrl: ISSUER.replace("/auth/v1", ""),
    runtime,
  };
  const client = createAccountClient(clientOptions);
  return {
    client,
    clientOptions,
    clock,
    storage,
    sessionStorage,
    location,
    history,
    fetchMock,
    events,
    fireStorageEvent: (key: string | null) => listeners.forEach((listener) => listener({ key })),
  };
}

/** Stores a session whose access token expires `expiresInSeconds` from the fake clock. */
export function seedSession(
  env: ReturnType<typeof createEnv>,
  expiresInSeconds: number,
  overrides: Record<string, unknown> = {},
) {
  const nowSeconds = Math.floor(env.clock.ms / 1_000);
  const exp = nowSeconds + expiresInSeconds;
  const session = {
    accessToken: makeJwt({ exp, iat: nowSeconds }, nowSeconds),
    refreshToken: "refresh-old",
    expiresAt: exp,
    user: { id: "aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee", email: "zac@example.com" },
    ...overrides,
  };
  env.storage.setItem("fawxzzy.finance.auth.v1", JSON.stringify(session));
  return session;
}
