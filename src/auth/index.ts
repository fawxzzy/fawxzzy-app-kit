export { createAccountClient, normalizeReturnPath, DEFAULT_PORTAL_ORIGIN } from "./client.js";
export { challengeFromVerifier, createPkcePair, base64UrlEncode } from "./pkce.js";
export type { PkcePair } from "./pkce.js";
export { AccountAuthError } from "./types.js";
export type {
  AccountAuthErrorCategory,
  AccountClient,
  AccountClientOptions,
  AccountRuntime,
  AccountSession,
  AccountUser,
  HandleRedirectResult,
} from "./types.js";
