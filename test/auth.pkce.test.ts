import { createHash, webcrypto } from "node:crypto";
import { describe, expect, it } from "vitest";
import { base64UrlEncode, challengeFromVerifier, createPkcePair } from "../src/auth/index.js";

const crypto = webcrypto as unknown as Crypto;

describe("PKCE", () => {
  it("matches the RFC 7636 appendix B vector", async () => {
    const challenge = await challengeFromVerifier("dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk", crypto);
    expect(challenge).toBe("E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM");
  });

  it("creates a 43 character url-safe verifier whose challenge is the S256 digest", async () => {
    const pair = await createPkcePair(crypto);
    expect(pair.verifier).toMatch(/^[A-Za-z0-9_-]{43}$/);
    const expected = createHash("sha256").update(pair.verifier).digest("base64url");
    expect(pair.challenge).toBe(expected);
  });

  it("creates a different verifier each time", async () => {
    const first = await createPkcePair(crypto);
    const second = await createPkcePair(crypto);
    expect(first.verifier).not.toBe(second.verifier);
  });

  it("encodes base64url without padding or unsafe characters", () => {
    expect(base64UrlEncode(new Uint8Array([251, 255, 254]))).toBe("-__-");
    expect(base64UrlEncode(new Uint8Array([1]))).toBe("AQ");
    expect(base64UrlEncode(new Uint8Array([]))).toBe("");
  });
});
