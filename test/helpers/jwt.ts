export const ISSUER = "https://proj.supabase.co/auth/v1";
export const CLIENT_ID = "11111111-2222-4333-8444-555555555555";
export const USER_ID = "aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee";
export const SESSION_ID = "99999999-8888-4777-8666-555555555555";

const encode = (value: unknown): string =>
  Buffer.from(JSON.stringify(value)).toString("base64url");

export function makeJwt(overrides: Record<string, unknown> = {}, nowSeconds = 1_800_000_000): string {
  const claims = {
    iss: ISSUER,
    client_id: CLIENT_ID,
    role: "authenticated",
    aud: "authenticated",
    sub: USER_ID,
    session_id: SESSION_ID,
    email: "zac@example.com",
    iat: nowSeconds,
    exp: nowSeconds + 3_600,
    ...overrides,
  };
  return `${encode({ alg: "ES256", typ: "JWT" })}.${encode(claims)}.signature`;
}
