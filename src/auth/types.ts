export interface AccountUser {
  id: string;
  email: string | null;
}

export interface AccountSession {
  accessToken: string;
  refreshToken: string;
  /** Access token expiry, seconds since the epoch (the JWT exp claim). */
  expiresAt: number;
  user: AccountUser;
}

export type AccountAuthErrorCategory =
  | "storage_unavailable"
  | "authorization_unavailable"
  | "callback_malformed"
  | "callback_rejected"
  | "state_mismatch"
  | "pending_expired"
  | "exchange_failed";

export class AccountAuthError extends Error {
  readonly category: AccountAuthErrorCategory;

  constructor(category: AccountAuthErrorCategory, message?: string) {
    super(message ?? category);
    this.name = "AccountAuthError";
    this.category = category;
  }
}

export type HandleRedirectResult =
  | { status: "none" }
  | { status: "signed-in"; session: AccountSession; returnPath: string }
  | { status: "failed"; category: AccountAuthErrorCategory };

export type StorageLike = Pick<Storage, "getItem" | "setItem" | "removeItem">;

export interface LocationLike {
  origin: string;
  pathname: string;
  search: string;
  hash: string;
  assign(url: string): void;
}

export interface HistoryLike {
  replaceState(data: unknown, unused: string, url?: string | URL | null): void;
}

export interface LockManagerLike {
  request<T>(
    name: string,
    options: { signal?: AbortSignal },
    callback: () => Promise<T>,
  ): Promise<T>;
}

export interface EventTargetLike {
  addEventListener(type: "storage", listener: (event: { key: string | null }) => void): void;
  removeEventListener(type: "storage", listener: (event: { key: string | null }) => void): void;
}

/** Everything the client touches in the browser. Every field defaults to the real global; tests inject fakes. */
export interface AccountRuntime {
  fetch: typeof fetch;
  crypto: Crypto;
  storage: StorageLike;
  sessionStorage: StorageLike;
  location: LocationLike;
  history: HistoryLike;
  now: () => number;
  locks: LockManagerLike | null;
  events: EventTargetLike | null;
}

export interface AccountClientOptions {
  appId: string;
  clientId: string;
  redirectUri: string;
  supabaseUrl: string;
  storageKey?: string;
  portalOrigin?: string;
  scope?: string;
  runtime?: Partial<AccountRuntime>;
}

export interface AccountClient {
  /** Starts the OAuth 2.1 + PKCE redirect to account.fawxzzy.com. `returnPath` must be a same-origin path. */
  signIn(returnPath?: string): Promise<void>;
  /** Call once on boot. Completes a pending sign-in when the URL carries an OAuth callback. */
  handleRedirect(): Promise<HandleRedirectResult>;
  /** The stored session, or null. The access token may be near expiry; use getAccessToken() for requests. */
  getSession(): AccountSession | null;
  /** A usable access token, refreshing it first when it is near expiry. Matches supabase-js `accessToken`. */
  getAccessToken(): Promise<string | null>;
  /** Subscribes to session changes (sign-in, refresh, sign-out, other tabs). Returns an unsubscribe function. */
  onChange(callback: (session: AccountSession | null) => void): () => void;
  /** Clears the local session. */
  signOut(): Promise<void>;
  /** Link into the account portal, for example the account settings page. */
  getPortalUrl(route?: "account" | "reset-password" | "privacy" | "terms"): string;
}
