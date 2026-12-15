import { env } from "cloudflare:test";
import { beforeEach, describe, expect, it } from "vitest";
import { DRIVE_SCOPE, GOOGLE_CLIENT_ID } from "../../shared/google";
import { hashToken } from "../auth";
import {
  call,
  claims,
  cookiePair,
  count,
  DAY,
  googleRequests,
  issueCode,
  nav,
  PROD,
  req,
  resetFakeGoogle,
  setCookie,
  signIn,
  signInFlow,
  signToken,
  T0,
} from "./helpers";

const LOCAL = "http://localhost:8787";
const WWW = "https://www.writeorexplode.com";
const START = "/api/auth/google";
const CALLBACK = "/api/auth/google/callback";

beforeEach(async () => {
  resetFakeGoogle();
  await env.DB.batch([
    env.DB.prepare("DELETE FROM drive_credentials"),
    env.DB.prepare("DELETE FROM runs"),
    env.DB.prepare("DELETE FROM auth_sessions"),
    env.DB.prepare("DELETE FROM users"),
  ]);
});

const location = (res: Response) => new URL(res.headers.get("Location")!);
const tokenCalls = () => googleRequests.filter((r) => r.url === "https://oauth2.googleapis.com/token");

/** Start sign-in and return the Google URL and the state cookie. */
async function start(base = PROD, query = `return=${encodeURIComponent(base)}`, cookie?: string) {
  const res = await call(nav(`${base}${START}?${query}`, cookie));
  return { res, google: res.status === 302 ? location(res) : null, state: setCookie(res, /woe_oauth=/) };
}

describe("GET /api/auth/google (off to Google)", () => {
  it("sends the browser to Google with everything sign-in asks for", async () => {
    const { res, google } = await start();
    expect(res.status).toBe(302);
    expect(google!.origin + google!.pathname).toBe("https://accounts.google.com/o/oauth2/v2/auth");
    const p = Object.fromEntries(google!.searchParams);
    expect(p).toEqual({
      client_id: GOOGLE_CLIENT_ID,
      redirect_uri: `${PROD}${CALLBACK}`,
      response_type: "code",
      scope: `openid email profile ${DRIVE_SCOPE}`,
      access_type: "offline",
      include_granted_scopes: "true",
      state: expect.stringMatching(/^[A-Za-z0-9_-]{43}$/),
      code_challenge: expect.stringMatching(/^[A-Za-z0-9_-]{43}$/),
      code_challenge_method: "S256",
      prompt: "select_account",
    });
    expect(res.headers.get("Cache-Control")).toBe("no-store");
    expect(res.headers.get("Referrer-Policy")).toBe("no-referrer");
  });

  it("sets a short-lived, host-locked state cookie on https, and a plain one on localhost", async () => {
    const prod = (await start()).state!;
    expect(prod).toMatch(/^__Host-woe_oauth=[A-Za-z0-9_-]+; Path=\/; Secure; HttpOnly; SameSite=Lax; Max-Age=600$/);
    const local = (await start(LOCAL)).state!;
    expect(local).toMatch(/^woe_oauth=[A-Za-z0-9_-]+; Path=\/; HttpOnly; SameSite=Lax; Max-Age=600$/);
  });

  it("never puts the PKCE verifier in the URL", async () => {
    const { google, state } = await start();
    const value = state!.split(";")[0].split("=")[1];
    const st = JSON.parse(atob(value.replace(/-/g, "+").replace(/_/g, "/"))) as { v: string };
    expect(google!.toString()).not.toContain(st.v);
  });

  it("refuses plain http on any other host", async () => {
    const res = await call(nav(`http://writeorexplode.com${START}`));
    expect(res.status).toBe(403);
    expect(res.headers.get("Set-Cookie")).toBeNull();
  });

  it("goes straight back with ?auth=unavailable when the client secret isn't set", async () => {
    const res = await call(nav(`${PROD}${START}?return=${PROD}`), T0, { ...env, GOOGLE_CLIENT_SECRET: undefined } as unknown as Env);
    expect(res.status).toBe(302);
    expect(res.headers.get("Location")).toBe(`${PROD}/?auth=unavailable`);
  });

  it("connecting Drive asks for consent on the signed-in account", async () => {
    const cookie = await signIn();
    const { google } = await start(PROD, `return=${PROD}&drive=1`, cookie);
    expect(google!.searchParams.get("prompt")).toBe("consent");
    expect(google!.searchParams.get("login_hint")).toBe("ada@example.com");
  });

  it("only ever returns to an origin it trusts", async () => {
    const returnOf = async (base: string, ret: string) => {
      const { state } = await start(base, `return=${encodeURIComponent(ret)}`);
      const value = state!.split(";")[0].split("=")[1];
      return (JSON.parse(atob(value.replace(/-/g, "+").replace(/_/g, "/"))) as { r: string }).r;
    };
    expect(await returnOf(PROD, PROD)).toBe(PROD);
    for (const evil of ["https://evil.example", "//evil.example", "javascript:alert(1)", WWW, `${PROD}/somewhere`, "http://localhost:5173"]) {
      expect(await returnOf(PROD, evil), evil).toBe(PROD);
    }
    expect(await returnOf(LOCAL, "http://localhost:5173")).toBe("http://localhost:5173");
    expect(await returnOf(LOCAL, "https://evil.example")).toBe(LOCAL);
  });
});

describe("GET /api/auth/google/callback (back from Google)", () => {
  it("signs in, sets a __Host- session cookie, clears the state cookie and goes back to the app", async () => {
    const { callback } = await signInFlow();
    expect(callback.status).toBe(302);
    expect(callback.headers.get("Location")).toBe(`${PROD}/`);
    expect(callback.headers.get("Referrer-Policy")).toBe("no-referrer");
    const session = setCookie(callback, /woe_session=/)!;
    expect(session).toMatch(/^__Host-woe_session=[A-Za-z0-9_-]{43}; Path=\/; Secure; HttpOnly; SameSite=Lax; Max-Age=2592000$/);
    expect(session).not.toContain("Domain");
    expect(setCookie(callback, /woe_oauth=/)).toMatch(/^__Host-woe_oauth=; .*Max-Age=0/);
    const user = await env.DB.prepare("SELECT * FROM users").first();
    expect(user).toMatchObject({ id: "1234567890", email: "ada@example.com", name: "Ada Lovelace", created_at: T0, last_login_at: T0 });
  });

  it("uses a plain session cookie without Secure on localhost", async () => {
    const { callback } = await signInFlow(LOCAL);
    expect(setCookie(callback, /woe_session=/)).toMatch(/^woe_session=[^;]+; Path=\/; HttpOnly; SameSite=Lax/);
  });

  it("goes back to the Vite dev server when sign-in started there", async () => {
    const { callback } = await signInFlow(LOCAL, { returnTo: "http://localhost:5173" });
    expect(callback.headers.get("Location")).toBe("http://localhost:5173/");
  });

  it("sends Google the code, our client and secret, the PKCE verifier and the callback URL", async () => {
    await signInFlow();
    const exchange = tokenCalls().find((r) => r.form.get("grant_type") === "authorization_code")!;
    expect(Object.fromEntries(exchange.form)).toEqual({
      code: expect.stringMatching(/^code-/),
      client_id: GOOGLE_CLIENT_ID,
      client_secret: "test-secret",
      redirect_uri: `${PROD}${CALLBACK}`,
      code_verifier: expect.stringMatching(/^[A-Za-z0-9_-]{43}$/),
      grant_type: "authorization_code",
    });
  });

  it("stores only a hash of the session token", async () => {
    const token = (await signIn()).split("=")[1];
    const rows = await env.DB.prepare("SELECT id FROM auth_sessions").all<{ id: string }>();
    expect(rows.results).toEqual([{ id: await hashToken(token) }]);
  });

  it("refreshes the profile on the next sign-in but keeps created_at", async () => {
    await signIn();
    const later = T0 + 5 * DAY;
    await signIn(PROD, claims({ name: "Ada King", picture: "https://lh3.googleusercontent.com/a/new" }, later), later);
    const user = await env.DB.prepare("SELECT * FROM users").first();
    expect(user).toMatchObject({ name: "Ada King", created_at: T0, updated_at: later, last_login_at: later });
    expect(await count("SELECT count(*) AS n FROM users")).toBe(1);
  });

  it("replaces the session the browser already had", async () => {
    const first = await signIn();
    await signIn(PROD, claims(), T0, { cookie: first });
    expect(await count("SELECT count(*) AS n FROM auth_sessions")).toBe(1);
    expect((await call(req("GET", `${PROD}/api/me`, { cookie: first }))).status).toBe(401);
  });

  it("clears the user's expired sessions when starting a new one", async () => {
    await signIn();
    await signIn(PROD, claims({}, T0 + 31 * DAY), T0 + 31 * DAY);
    expect(await count("SELECT count(*) AS n FROM auth_sessions")).toBe(1);
  });

  it("comes back with ?auth=denied when they cancel on Google's screen, without calling Google", async () => {
    const { state, google } = await start();
    const res = await call(nav(`${PROD}${CALLBACK}?error=access_denied&state=${google!.searchParams.get("state")}`, state!.split(";")[0]));
    expect(res.headers.get("Location")).toBe(`${PROD}/?auth=denied`);
    expect(setCookie(res, /woe_oauth=/)).toContain("Max-Age=0");
    expect(googleRequests).toHaveLength(0);
    expect(await count("SELECT count(*) AS n FROM users")).toBe(0);
  });

  it("refuses a callback with no state cookie, a different state, or an old one, without calling Google", async () => {
    const { state, google } = await start();
    const pair = state!.split(";")[0];
    const s = google!.searchParams.get("state")!;
    const code = issueCode({ idToken: await signToken() });
    for (const [url, cookie, now] of [
      [`${PROD}${CALLBACK}?code=${code}&state=${s}`, undefined, T0],
      [`${PROD}${CALLBACK}?code=${code}&state=${"x".repeat(43)}`, pair, T0],
      [`${PROD}${CALLBACK}?code=${code}`, pair, T0],
      [`${PROD}${CALLBACK}?code=${code}&state=${s}`, pair, T0 + 11 * 60 * 1000],
      [`${PROD}${CALLBACK}?code=${code}&state=${s}`, "__Host-woe_oauth=not-json", T0],
    ] as const) {
      const res = await call(nav(url, cookie), now);
      expect(res.headers.get("Location"), url).toBe(`${PROD}/?auth=failed`);
      expect(res.headers.getSetCookie().some((c) => c.includes("woe_session=") && !c.includes("Max-Age=0"))).toBe(false);
    }
    expect(googleRequests).toHaveLength(0);
    expect(await count("SELECT count(*) AS n FROM users")).toBe(0);
  });

  it("refuses a code Google won't exchange (spent, or a wrong PKCE verifier)", async () => {
    const { state, google } = await start();
    const s = google!.searchParams.get("state")!;
    const wrongChallenge = issueCode({ idToken: await signToken(), challenge: "not-the-challenge" });
    for (const code of ["used", wrongChallenge]) {
      const res = await call(nav(`${PROD}${CALLBACK}?code=${code}&state=${s}`, state!.split(";")[0]));
      expect(res.headers.get("Location")).toBe(`${PROD}/?auth=failed`);
    }
    expect(await count("SELECT count(*) AS n FROM users")).toBe(0);
  });

  it("comes back with ?auth=unverified or ?auth=failed for ID tokens it won't accept", async () => {
    const unverified = await signInFlow(PROD, { payload: claims({ email_verified: false }) });
    expect(unverified.callback.headers.get("Location")).toBe(`${PROD}/?auth=unverified`);
    const wrongAudience = await signInFlow(PROD, { payload: claims({ aud: "someone-else" }) });
    expect(wrongAudience.callback.headers.get("Location")).toBe(`${PROD}/?auth=failed`);
    expect(await count("SELECT count(*) AS n FROM users")).toBe(0);
  });

  it("comes back with ?auth=unavailable when Google is down or unreachable", async () => {
    const { state, google } = await start();
    const s = google!.searchParams.get("state")!;
    const down = await call(nav(`${PROD}${CALLBACK}?code=down&state=${s}`, state!.split(";")[0]));
    expect(down.headers.get("Location")).toBe(`${PROD}/?auth=unavailable`);
    const unreachable = await call(nav(`${PROD}${CALLBACK}?code=x&state=${s}`, state!.split(";")[0]), T0, env, {
      googleFetch: async () => {
        throw new TypeError("network");
      },
    });
    expect(unreachable.headers.get("Location")).toBe(`${PROD}/?auth=unavailable`);
  });
});

describe("sign-in and Drive", () => {
  const row = () => env.DB.prepare("SELECT * FROM drive_credentials").first<Record<string, unknown>>();

  it("keeps Google's refresh token, encrypted, when Drive is allowed", async () => {
    await signIn();
    const r = await row();
    expect(r).toMatchObject({ user_id: "1234567890", key_version: 1, scope: `openid email profile ${DRIVE_SCOPE}`, created_at: T0 });
    const bytes = new Uint8Array(r!.ciphertext as ArrayBuffer);
    expect(new TextDecoder().decode(bytes)).not.toContain("rt-");
    expect(JSON.stringify(r)).not.toContain("rt-");
  });

  it("signs in without Drive when they untick it, and /api/me says so", async () => {
    const cookie = await signIn(PROD, claims(), T0, { scope: "openid email profile" });
    expect(await row()).toBeNull();
    const me = await (await call(req("GET", `${PROD}/api/me`, { cookie }))).json<{ user: { drive: boolean } }>();
    expect(me.user.drive).toBe(false);
  });

  it("keeps the stored token when Google sends no new one", async () => {
    await signIn();
    const before = await row();
    await signIn(PROD, claims({}, T0 + DAY), T0 + DAY, { refreshToken: null });
    expect(await row()).toEqual(before);
  });

  it("replaces the token on a new consent, without revoking the old one", async () => {
    await signIn();
    const before = await row();
    await signIn(PROD, claims({}, T0 + DAY), T0 + DAY);
    const after = await row();
    expect(after!.ciphertext).not.toEqual(before!.ciphertext);
    expect(after).toMatchObject({ created_at: T0, updated_at: T0 + DAY });
    expect(googleRequests.some((r) => r.url.endsWith("/revoke"))).toBe(false);
  });

  it("asks Google once more, with consent, when Drive is allowed but there's no token anywhere", async () => {
    const flow = await signInFlow(PROD, { refreshToken: null });
    expect(flow.bounced).toBe(true);
    // The second trip (made by signInFlow) asked for consent on that account.
    expect(flow.callback.headers.get("Location")).toBe(`${PROD}/`);
    expect(await row()).not.toBeNull();
    expect(await count("SELECT count(*) AS n FROM auth_sessions")).toBe(1);
  });

  it("bounces at most once, and signs in anyway", async () => {
    // Google keeps sending no refresh token.
    const first = await call(nav(`${PROD}${START}?return=${PROD}`));
    let google = location(first);
    let cookie = cookiePair(first, /woe_oauth=/);
    for (let trip = 1; trip <= 2; trip++) {
      const code = issueCode({ idToken: await signToken(), refreshToken: null, challenge: google.searchParams.get("code_challenge") });
      const res = await call(nav(`${PROD}${CALLBACK}?code=${code}&state=${google.searchParams.get("state")}`, cookie));
      if (trip === 1) {
        expect(location(res).searchParams.get("prompt")).toBe("consent");
        expect(location(res).searchParams.get("login_hint")).toBe("ada@example.com");
        expect(setCookie(res, /woe_session=/)).toBeDefined(); // already signed in
        google = location(res);
        cookie = cookiePair(res, /woe_oauth=/);
      } else {
        expect(res.headers.get("Location")).toBe(`${PROD}/`);
      }
    }
    expect(await row()).toBeNull();
  });

  it("signs in without storing anything when the encryption key isn't set", async () => {
    const noKey = { ...env, DRIVE_TOKEN_KEY: undefined } as unknown as Env;
    const first = await call(nav(`${PROD}${START}?return=${PROD}`), T0, noKey);
    const google = location(first);
    const code = issueCode({ idToken: await signToken() });
    const res = await call(nav(`${PROD}${CALLBACK}?code=${code}&state=${google.searchParams.get("state")}`, cookiePair(first, /woe_oauth=/)), T0, noKey);
    expect(res.headers.get("Location")).toBe(`${PROD}/`);
    expect(await row()).toBeNull();
  });

  it("connecting Drive comes back with ?drive=connected, or ?drive=denied if they say no", async () => {
    const cookie = await signIn(PROD, claims(), T0, { scope: "openid email profile" });
    const yes = await signInFlow(PROD, { cookie, drive: true });
    expect(yes.callback.headers.get("Location")).toBe(`${PROD}/?drive=connected`);
    expect(await row()).not.toBeNull();

    await env.DB.prepare("DELETE FROM drive_credentials").run();
    const no = await signInFlow(PROD, { cookie, drive: true, scope: "openid email profile" });
    expect(no.callback.headers.get("Location")).toBe(`${PROD}/?drive=denied`);

    const { state, google } = await start(PROD, `return=${PROD}&drive=1`, cookie);
    const cancel = await call(nav(`${PROD}${CALLBACK}?error=access_denied&state=${google!.searchParams.get("state")}`, state!.split(";")[0]));
    expect(cancel.headers.get("Location")).toBe(`${PROD}/?drive=denied`);
  });
});
