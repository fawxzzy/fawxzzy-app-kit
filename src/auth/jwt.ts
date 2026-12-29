export type JwtClaims = Record<string, unknown>;

const MAX_TOKEN_LENGTH = 4_096;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export const isRecord = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === "object" && !Array.isArray(value);

export const isTokenString = (value: unknown): value is string =>
  typeof value === "string" && value.length > 0 && value.length <= MAX_TOKEN_LENGTH;

/** Decodes (does not verify) a JWT payload. Servers still validate the signature. */
export function decodeClaims(token: unknown): JwtClaims | null {
  if (!isTokenString(token)) return null;
  const parts = token.split(".");
  if (parts.length !== 3) return null;
  try {
    const payload = (parts[1] ?? "").replace(/-/g, "+").replace(/_/g, "/");
    const padded = payload.padEnd(Math.ceil(payload.length / 4) * 4, "=");
    const bytes = Uint8Array.from(atob(padded), (char) => char.charCodeAt(0));
    const value: unknown = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes));
    return isRecord(value) ? value : null;
  } catch {
    return null;
  }
}

export interface ClaimBinding {
  issuer: string;
  clientId: string;
  nowSeconds: number;
}

/** Binds an access token to this issuer and OAuth client. Mirrors Mazer's legacyOAuthRefresh checks. */
export function claimsAreBound(claims: JwtClaims, binding: ClaimBinding): boolean {
  const { exp, iat } = claims;
  return (
    claims.iss === binding.issuer &&
    claims.client_id === binding.clientId &&
    claims.role === "authenticated" &&
    (claims.aud === "authenticated" || (Array.isArray(claims.aud) && claims.aud.includes("authenticated"))) &&
    typeof claims.sub === "string" &&
    UUID.test(claims.sub) &&
    typeof claims.session_id === "string" &&
    UUID.test(claims.session_id) &&
    typeof exp === "number" &&
    Number.isSafeInteger(exp) &&
    exp > binding.nowSeconds &&
    typeof iat === "number" &&
    Number.isSafeInteger(iat) &&
    iat <= binding.nowSeconds + 60
  );
}
