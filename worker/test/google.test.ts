import { SignJWT } from "jose";
import { describe, expect, it } from "vitest";
import { SignInError, verifyGoogleIdToken } from "../google";
import { claims, otherKeyPair, signToken, T0, testKeys } from "./helpers";

const now = new Date(T0);
const verify = (token: string, at = now) => verifyGoogleIdToken(token, testKeys, at);
const code = (p: Promise<unknown>) =>
  p.then(
    () => "ok",
    (e) => (e instanceof SignInError ? e.code : `unexpected: ${e}`),
  );

describe("verifyGoogleIdToken", () => {
  it("accepts a valid token and returns the profile", async () => {
    expect(await verify(await signToken())).toEqual({
      sub: "1234567890",
      email: "ada@example.com",
      name: "Ada Lovelace",
      picture: "https://lh3.googleusercontent.com/a/ada",
    });
  });

  it("accepts both issuer forms Google documents", async () => {
    expect(await code(verify(await signToken(claims({ iss: "accounts.google.com" }))))).toBe("ok");
    expect(await code(verify(await signToken(claims({ iss: "https://evil.example.com" }))))).toBe("invalid_token");
  });

  it("rejects a token for another client", async () => {
    expect(await code(verify(await signToken(claims({ aud: "someone-else.apps.googleusercontent.com" }))))).toBe("invalid_token");
  });

  it("rejects an expired token", async () => {
    const token = await signToken(claims({ exp: Math.floor(T0 / 1000) - 120 }));
    expect(await code(verify(token))).toBe("invalid_token");
  });

  it("rejects a token issued more than 10 minutes ago (plus 60 s clock tolerance), even if not expired", async () => {
    const token = await signToken(claims({}, T0 - 12 * 60 * 1000));
    expect(await code(verify(token))).toBe("invalid_token");
    expect(await code(verify(await signToken(claims({}, T0 - 9 * 60 * 1000))))).toBe("ok");
  });

  it("requires a verified email", async () => {
    expect(await code(verify(await signToken(claims({ email_verified: false }))))).toBe("email_unverified");
    expect(await code(verify(await signToken(claims({ email_verified: undefined }))))).toBe("email_unverified");
    expect(await code(verify(await signToken(claims({ email_verified: "true" }))))).toBe("email_unverified");
  });

  it("requires sub and email", async () => {
    expect(await code(verify(await signToken(claims({ sub: undefined }))))).toBe("invalid_token");
    expect(await code(verify(await signToken(claims({ email: undefined }))))).toBe("invalid_token");
  });

  it("rejects a token signed by another key", async () => {
    expect(await code(verify(await signToken(claims(), { key: otherKeyPair.privateKey })))).toBe("invalid_token");
    expect(await code(verify(await signToken(claims(), { key: otherKeyPair.privateKey, kid: "unknown" })))).toBe("invalid_token");
  });

  it("rejects HS256 and unsigned tokens", async () => {
    const hs = await new SignJWT(claims())
      .setProtectedHeader({ alg: "HS256", kid: "test-key-1" })
      .sign(new TextEncoder().encode("a-shared-secret-that-is-long-enough-32b"));
    expect(await code(verify(hs))).toBe("invalid_token");
    const b64 = (o: object) => btoa(JSON.stringify(o)).replace(/=+$/, "").replace(/\+/g, "-").replace(/\//g, "_");
    expect(await code(verify(`${b64({ alg: "none" })}.${b64(claims())}.`))).toBe("invalid_token");
  });

  it("rejects garbage", async () => {
    expect(await code(verify("not-a-jwt"))).toBe("invalid_token");
    expect(await code(verify("a.b.c"))).toBe("invalid_token");
  });

  it("keeps only https pictures and trims long names", async () => {
    const p = await verify(await signToken(claims({ picture: "http://example.com/a.png", name: "x".repeat(300) })));
    expect(p.picture).toBeNull();
    expect(p.name).toHaveLength(200);
  });

  it("reports Google being unreachable separately from a bad token", async () => {
    const failing = async () => {
      throw new TypeError("fetch failed");
    };
    expect(await code(verifyGoogleIdToken(await signToken(), failing, now))).toBe("google_unavailable");
  });
});
