import { env } from "cloudflare:test";
import { beforeEach, describe, expect, it } from "vitest";
import { DRIVE_SCOPE, GOOGLE_CLIENT_ID } from "../../shared/google";
import { driveKey, open, seal } from "../crypto";
import { storeDriveToken } from "../drive";
import { call, claims, count, fakeGoogleState, googleRequests, PROD, req, resetFakeGoogle, signIn, T0 } from "./helpers";

beforeEach(async () => {
  resetFakeGoogle();
  await env.DB.batch([env.DB.prepare("DELETE FROM drive_credentials"), env.DB.prepare("DELETE FROM auth_sessions"), env.DB.prepare("DELETE FROM users")]);
});

const token = (cookie?: string, e: Env = env) => call(req("POST", `${PROD}/api/drive/token`, { cookie, body: {} }), T0, e);
const ADA = "1234567890";

/** Swap the stored refresh token for one the fake Google treats specially. */
async function storeRefresh(refresh: string): Promise<void> {
  await storeDriveToken(env.DB, (await driveKey(env.DRIVE_TOKEN_KEY))!, ADA, refresh, ["openid", DRIVE_SCOPE], T0);
}

describe("POST /api/drive/token", () => {
  it("hands back a fresh access token, limited to drive.file", async () => {
    const cookie = await signIn();
    const res = await token(cookie);
    expect(res.status).toBe(200);
    const body = await res.json<{ access_token: string; expires_in: number }>();
    expect(body).toEqual({ access_token: expect.stringMatching(/^at:rt-/), expires_in: 3599 });
    expect(res.headers.get("Cache-Control")).toBe("no-store");
    const refresh = googleRequests.at(-1)!;
    expect(refresh.url).toBe("https://oauth2.googleapis.com/token");
    expect(Object.fromEntries(refresh.form)).toEqual({
      refresh_token: expect.stringMatching(/^rt-/),
      client_id: GOOGLE_CLIENT_ID,
      client_secret: "test-secret",
      grant_type: "refresh_token",
      scope: DRIVE_SCOPE,
    });
  });

  it("never sends the refresh token to the browser", async () => {
    const cookie = await signIn();
    const text = await (await token(cookie)).text();
    expect(text).not.toMatch(/"rt-/);
    expect(text).not.toContain("refresh");
  });

  it("answers 401 when signed out", async () => {
    const res = await token();
    expect(res.status).toBe(401);
    expect(await res.json()).toEqual({ error: "signed_out" });
  });

  it("answers 409 drive_not_connected when Drive was never allowed", async () => {
    const cookie = await signIn(PROD, claims(), T0, { scope: "openid email profile" });
    const res = await token(cookie);
    expect(res.status).toBe(409);
    expect(await res.json()).toEqual({ error: "drive_not_connected" });
  });

  it("forgets a token Google has revoked, and answers 409 so the browser reconnects", async () => {
    const cookie = await signIn();
    await storeRefresh("rt-revoked");
    expect((await token(cookie)).status).toBe(409);
    expect(await count("SELECT count(*) AS n FROM drive_credentials")).toBe(0);
    const me = await (await call(req("GET", `${PROD}/api/me`, { cookie }))).json<{ user: { drive: boolean } }>();
    expect(me.user.drive).toBe(false);
  });

  it("treats a grant that no longer covers Drive as revoked", async () => {
    const cookie = await signIn();
    await storeRefresh("rt-nodrive");
    expect((await token(cookie)).status).toBe(409);
    expect(await count("SELECT count(*) AS n FROM drive_credentials")).toBe(0);
  });

  it("answers 502 and keeps the token when Google is down", async () => {
    const cookie = await signIn();
    await storeRefresh("rt-down");
    const res = await token(cookie);
    expect(res.status).toBe(502);
    expect(await res.json()).toEqual({ error: "google_unavailable" });
    expect(await count("SELECT count(*) AS n FROM drive_credentials")).toBe(1);
  });

  it("answers 503 not_configured without the key or the client secret", async () => {
    const cookie = await signIn();
    expect((await token(cookie, { ...env, DRIVE_TOKEN_KEY: undefined } as unknown as Env)).status).toBe(503);
    expect((await token(cookie, { ...env, DRIVE_TOKEN_KEY: "dG9vIHNob3J0" } as unknown as Env)).status).toBe(503);
    expect((await token(cookie, { ...env, GOOGLE_CLIENT_SECRET: undefined } as unknown as Env)).status).toBe(503);
  });

  it("deletes a stored token that won't decrypt (moved to another user, or another key)", async () => {
    const cookie = await signIn();
    await signIn(PROD, claims({ sub: "999", email: "bob@example.com" }));
    // Put Bob's encrypted token in Ada's row.
    await env.DB.prepare("UPDATE drive_credentials SET iv = (SELECT iv FROM drive_credentials WHERE user_id = '999'), ciphertext = (SELECT ciphertext FROM drive_credentials WHERE user_id = '999') WHERE user_id = ?")
      .bind(ADA)
      .run();
    expect((await token(cookie)).status).toBe(409);
    expect(await count("SELECT count(*) AS n FROM drive_credentials WHERE user_id = ?", ADA)).toBe(0);
    expect(await count("SELECT count(*) AS n FROM drive_credentials WHERE user_id = '999'")).toBe(1);
  });

  it("goes through the CSRF guard", async () => {
    const cookie = await signIn();
    expect((await call(req("POST", `${PROD}/api/drive/token`, { cookie, body: {}, origin: "https://evil.example" }))).status).toBe(403);
    expect((await call(req("POST", `${PROD}/api/drive/token`, { cookie, body: {}, contentType: "text/plain" }))).status).toBe(415);
  });
});

describe("DELETE /api/drive (disconnect)", () => {
  it("revokes with Google and deletes the token", async () => {
    const cookie = await signIn();
    const res = await call(req("DELETE", `${PROD}/api/drive`, { cookie }));
    expect(res.status).toBe(204);
    const revoke = googleRequests.find((r) => r.url === "https://oauth2.googleapis.com/revoke")!;
    expect(revoke.form.get("token")).toMatch(/^rt-/);
    expect(await count("SELECT count(*) AS n FROM drive_credentials")).toBe(0);
    expect((await token(cookie)).status).toBe(409);
    // Still signed in.
    expect((await call(req("GET", `${PROD}/api/me`, { cookie }))).status).toBe(200);
  });

  it("deletes the token even when Google doesn't answer", async () => {
    const cookie = await signIn();
    fakeGoogleState.revokeFails = true;
    expect((await call(req("DELETE", `${PROD}/api/drive`, { cookie }))).status).toBe(204);
    expect(await count("SELECT count(*) AS n FROM drive_credentials")).toBe(0);
  });

  it("answers 401 when signed out, and refuses other sites", async () => {
    expect((await call(req("DELETE", `${PROD}/api/drive`))).status).toBe(401);
    const cookie = await signIn();
    expect((await call(req("DELETE", `${PROD}/api/drive`, { cookie, origin: "https://evil.example" }))).status).toBe(403);
    expect(await count("SELECT count(*) AS n FROM drive_credentials")).toBe(1);
  });
});

describe("encryption (crypto.ts)", () => {
  it("round-trips, with a fresh IV each time", async () => {
    const key = (await driveKey(env.DRIVE_TOKEN_KEY))!;
    const a = await seal(key, ADA, "secret-refresh-token");
    const b = await seal(key, ADA, "secret-refresh-token");
    expect(a.iv).toHaveLength(12);
    expect(a.iv).not.toEqual(b.iv);
    expect(await open(key, ADA, a)).toBe("secret-refresh-token");
  });

  it("won't decrypt for another user, or after tampering", async () => {
    const key = (await driveKey(env.DRIVE_TOKEN_KEY))!;
    const sealed = await seal(key, ADA, "secret-refresh-token");
    await expect(open(key, "999", sealed)).rejects.toThrow();
    const tampered = new Uint8Array(sealed.ciphertext);
    tampered[0] ^= 1;
    await expect(open(key, ADA, { iv: sealed.iv, ciphertext: tampered })).rejects.toThrow();
  });

  it("refuses keys that aren't 32 bytes of base64", async () => {
    for (const bad of [undefined, "", "not base64!", btoa("short"), btoa("x".repeat(33))]) expect(await driveKey(bad), String(bad)).toBeNull();
    expect(await driveKey(btoa("k".repeat(32)))).not.toBeNull();
  });
});
