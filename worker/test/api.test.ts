import { env } from "cloudflare:test";
import { beforeEach, describe, expect, it } from "vitest";
import { hashToken } from "../auth";
import { USER_DATA_TABLES } from "../users";
import { call, claims, cookiePair, count, DAY, PROD, req, signIn, signToken, T0, tokenRequests } from "./helpers";

beforeEach(async () => {
  tokenRequests.length = 0;
  await env.DB.batch([env.DB.prepare("DELETE FROM runs"), env.DB.prepare("DELETE FROM auth_sessions"), env.DB.prepare("DELETE FROM users")]);
});

/** The account tag the API should send: SHA-256 of a fixed prefix plus the Google sub, first 16 hex. */
async function tagFor(sub: string): Promise<string> {
  const d = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(`woe-account-tag:${sub}`));
  return [...new Uint8Array(d)].map((b) => b.toString(16).padStart(2, "0")).join("").slice(0, 16);
}
const ADA_TAG = await tagFor("1234567890");

const LOCAL = "http://localhost:8787";

describe("routing", () => {
  it("answers unknown /api paths with JSON 404", async () => {
    const res = await call(req("GET", `${PROD}/api/nope`));
    expect(res.status).toBe(404);
    expect(await res.json()).toEqual({ error: "not_found" });
    expect(res.headers.get("Cache-Control")).toBe("no-store");
  });

  it("answers a wrong method with 405 and Allow", async () => {
    const res = await call(req("PUT", `${PROD}/api/me`, { body: {} }));
    expect(res.status).toBe(405);
    expect(res.headers.get("Allow")).toBe("GET, DELETE");
  });

  it("answers paths outside /api with a plain 404", async () => {
    const res = await call(req("GET", `${PROD}/missing.png`));
    expect(res.status).toBe(404);
    expect(await res.text()).toBe("Not found");
  });

  it("answers 503 when there's no database (branch previews)", async () => {
    const noDb = { ...env, DB: undefined } as unknown as Env;
    const res = await call(req("GET", `${PROD}/api/me`), T0, noDb);
    expect(res.status).toBe(503);
    expect(await res.json()).toEqual({ error: "unavailable" });
  });

  it("sends no-store, nosniff and Vary: Cookie on every API response", async () => {
    for (const res of [await call(req("GET", `${PROD}/api/me`)), await call(req("DELETE", `${PROD}/api/session`))]) {
      expect(res.headers.get("Cache-Control")).toBe("no-store");
      expect(res.headers.get("X-Content-Type-Options")).toBe("nosniff");
      expect(res.headers.get("Vary")).toBe("Cookie");
    }
  });
});

describe("CSRF guard", () => {
  const post = async (url: string, opts: Parameters<typeof req>[2]) =>
    call(req("POST", url, { body: { code: await signToken() }, ...opts }));

  it("rejects a missing or foreign Origin", async () => {
    expect((await post(`${PROD}/api/session`, { origin: null })).status).toBe(403);
    expect((await post(`${PROD}/api/session`, { origin: "https://evil.example" })).status).toBe(403);
    expect((await post(`${PROD}/api/session`, { origin: "null" })).status).toBe(403);
    expect(await (await post(`${PROD}/api/session`, { origin: "https://evil.example" })).json()).toEqual({ error: "bad_origin" });
    expect((await call(req("DELETE", `${PROD}/api/me`, { origin: "https://evil.example" }))).status).toBe(403);
  });

  it("accepts the other production host", async () => {
    expect((await post("https://www.writeorexplode.com/api/session", { origin: PROD })).status).toBe(200);
  });

  it("rejects Sec-Fetch-Site other than same-origin", async () => {
    const res = await post(`${PROD}/api/session`, { headers: { "Sec-Fetch-Site": "cross-site" } });
    expect(res.status).toBe(403);
    expect((await post(`${PROD}/api/session`, { headers: { "Sec-Fetch-Site": "same-site" } })).status).toBe(403);
    expect((await post(`${PROD}/api/session`, { headers: { "Sec-Fetch-Site": "same-origin" } })).status).toBe(200);
  });

  it("requires a JSON content type on bodies", async () => {
    const form = await post(`${PROD}/api/session`, { contentType: "application/x-www-form-urlencoded" });
    expect(form.status).toBe(415);
    expect((await post(`${PROD}/api/session`, { contentType: "text/plain" })).status).toBe(415);
    expect((await post(`${PROD}/api/session`, { contentType: null })).status).toBe(415);
    expect((await post(`${PROD}/api/session`, { contentType: "application/json; charset=utf-8" })).status).toBe(200);
  });

  it("lets the Vite dev server on :5173 through to a local Worker, and nowhere else", async () => {
    expect((await post(`${LOCAL}/api/session`, { origin: "http://localhost:5173" })).status).toBe(200);
    expect((await post(`${PROD}/api/session`, { origin: "http://localhost:5173" })).status).toBe(403);
    expect((await post(`${LOCAL}/api/session`, { origin: "https://evil.example" })).status).toBe(403);
  });
});

describe("POST /api/session (sign in)", () => {
  it("creates the user and sets a __Host- cookie on https", async () => {
    const res = await call(req("POST", `${PROD}/api/session`, { body: { code: await signToken() } }));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({
      user: { name: "Ada Lovelace", email: "ada@example.com", picture: "https://lh3.googleusercontent.com/a/ada", tag: ADA_TAG },
    });
    const cookie = res.headers.get("Set-Cookie")!;
    expect(cookie).toMatch(/^__Host-woe_session=[A-Za-z0-9_-]{43}; /);
    expect(cookie).toContain("; Path=/");
    expect(cookie).toContain("; Secure");
    expect(cookie).toContain("; HttpOnly");
    expect(cookie).toContain("; SameSite=Lax");
    expect(cookie).toContain(`; Max-Age=${30 * 24 * 60 * 60}`);
    expect(cookie).not.toContain("Domain");

    const user = await env.DB.prepare("SELECT * FROM users").first();
    expect(user).toMatchObject({ id: "1234567890", email: "ada@example.com", name: "Ada Lovelace", created_at: T0, last_login_at: T0 });
  });

  it("uses a plain cookie without Secure on http://localhost", async () => {
    const res = await call(req("POST", `${LOCAL}/api/session`, { body: { code: await signToken() } }));
    expect(res.status).toBe(200);
    const cookie = res.headers.get("Set-Cookie")!;
    expect(cookie).toMatch(/^woe_session=/);
    expect(cookie).not.toContain("Secure");
    expect(cookie).toContain("HttpOnly");
  });

  it("refuses plain http on any other host", async () => {
    const res = await call(req("POST", "http://writeorexplode.com/api/session", { body: { code: await signToken() } }));
    expect(res.status).toBe(403);
    expect(await res.json()).toEqual({ error: "insecure" });
    expect(res.headers.get("Set-Cookie")).toBeNull();
  });

  it("stores only a hash of the session token", async () => {
    const pair = await signIn();
    const token = pair.split("=")[1];
    const rows = await env.DB.prepare("SELECT id FROM auth_sessions").all<{ id: string }>();
    expect(rows.results).toEqual([{ id: await hashToken(token) }]);
    expect(JSON.stringify(rows.results)).not.toContain(token);
  });

  it("refreshes the profile on the next sign-in but keeps created_at", async () => {
    await signIn();
    const later = T0 + 5 * DAY;
    await signIn(PROD, claims({ name: "Ada King", picture: "https://lh3.googleusercontent.com/a/new" }, later), later);
    const user = await env.DB.prepare("SELECT * FROM users").first();
    expect(user).toMatchObject({ name: "Ada King", picture: "https://lh3.googleusercontent.com/a/new", created_at: T0, updated_at: later, last_login_at: later });
    expect(await count("SELECT count(*) AS n FROM users")).toBe(1);
  });

  it("replaces the session the request already had", async () => {
    const first = await signIn();
    const res = await call(req("POST", `${PROD}/api/session`, { cookie: first, body: { code: await signToken() } }));
    expect(res.status).toBe(200);
    expect(await count("SELECT count(*) AS n FROM auth_sessions")).toBe(1);
    expect((await call(req("GET", `${PROD}/api/me`, { cookie: first }))).status).toBe(401);
  });

  it("clears the user's expired sessions when starting a new one", async () => {
    await signIn();
    await signIn(PROD, claims({}, T0 + 31 * DAY), T0 + 31 * DAY);
    expect(await count("SELECT count(*) AS n FROM auth_sessions")).toBe(1);
  });

  it("answers bad input with 400", async () => {
    for (const body of ["{not json", {}, { code: 42 }, { code: "" }, null, []]) {
      const res = await call(req("POST", `${PROD}/api/session`, { body: body === null ? "null" : body }));
      expect(res.status, JSON.stringify(body)).toBe(400);
      expect(await res.json()).toEqual({ error: "bad_request" });
    }
  });

  it("answers an invalid token with 401 invalid_token and an unverified email with 401 email_unverified", async () => {
    const bad = await call(req("POST", `${PROD}/api/session`, { body: { code: await signToken(claims({ aud: "x" })) } }));
    expect(bad.status).toBe(401);
    expect(await bad.json()).toEqual({ error: "invalid_token" });
    const unverified = await call(req("POST", `${PROD}/api/session`, { body: { code: await signToken(claims({ email_verified: false })) } }));
    expect(unverified.status).toBe(401);
    expect(await unverified.json()).toEqual({ error: "email_unverified" });
    expect(await count("SELECT count(*) AS n FROM users")).toBe(0);
  });

  it("refuses bodies over 4 KB", async () => {
    const res = await call(req("POST", `${PROD}/api/session`, { body: { code: "x".repeat(5 * 1024) } }));
    expect(res.status).toBe(413);
  });
});

describe("POST /api/session: the code exchange", () => {
  it("sends Google the code, our client and secret, and the page's origin as redirect_uri", async () => {
    const code = await signToken();
    expect((await call(req("POST", `${LOCAL}/api/session`, { origin: "http://localhost:5173", body: { code } }))).status).toBe(200);
    expect(tokenRequests).toHaveLength(1);
    expect(Object.fromEntries(tokenRequests[0])).toEqual({
      code,
      client_id: expect.stringContaining(".apps.googleusercontent.com"),
      client_secret: "test-secret",
      redirect_uri: "http://localhost:5173",
      grant_type: "authorization_code",
    });
  });

  it("tries redirect_uri=postmessage if Google says the origin doesn't match", async () => {
    const google: typeof fetch = async (_i, init) => {
      const form = new URLSearchParams(String(init?.body));
      tokenRequests.push(form);
      if (form.get("redirect_uri") !== "postmessage") return Response.json({ error: "redirect_uri_mismatch" }, { status: 400 });
      return Response.json({ id_token: form.get("code") });
    };
    const res = await call(req("POST", `${PROD}/api/session`, { body: { code: await signToken() } }), T0, env, { googleFetch: google });
    expect(res.status).toBe(200);
    expect(tokenRequests.map((f) => f.get("redirect_uri"))).toEqual([PROD, "postmessage"]);
  });

  it("answers a spent or made-up code with 401 invalid_token, and creates nobody", async () => {
    const res = await call(req("POST", `${PROD}/api/session`, { body: { code: "used" } }));
    expect(res.status).toBe(401);
    expect(await res.json()).toEqual({ error: "invalid_token" });
    expect(await count("SELECT count(*) AS n FROM users")).toBe(0);
  });

  it("answers 502 google_unavailable when Google is down or unreachable", async () => {
    const down = await call(req("POST", `${PROD}/api/session`, { body: { code: "down" } }));
    expect(down.status).toBe(502);
    expect(await down.json()).toEqual({ error: "google_unavailable" });
    const unreachable = await call(req("POST", `${PROD}/api/session`, { body: { code: "x" } }), T0, env, {
      googleFetch: async () => {
        throw new TypeError("network");
      },
    });
    expect(unreachable.status).toBe(502);
  });

  it("requires the X-Requested-With header Google's popup flow asks for", async () => {
    const res = await call(req("POST", `${PROD}/api/session`, { body: { code: await signToken() }, headers: { "X-Requested-With": "" } }));
    expect(res.status).toBe(403);
    expect(tokenRequests).toHaveLength(0);
  });

  it("answers 503 not_configured without the client secret, without calling Google", async () => {
    const res = await call(req("POST", `${PROD}/api/session`, { body: { code: await signToken() } }), T0, { ...env, GOOGLE_CLIENT_SECRET: undefined } as unknown as Env);
    expect(res.status).toBe(503);
    expect(await res.json()).toEqual({ error: "not_configured" });
    expect(tokenRequests).toHaveLength(0);
  });
});

describe("GET /api/me", () => {
  it("returns the signed-in person", async () => {
    const cookie = await signIn();
    const res = await call(req("GET", `${PROD}/api/me`, { cookie }));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ user: { name: "Ada Lovelace", email: "ada@example.com", picture: "https://lh3.googleusercontent.com/a/ada", tag: ADA_TAG } });
    expect(res.headers.get("Set-Cookie")).toBeNull(); // not renewed within a day
  });

  it("sends a stable, opaque account tag, never the Google sub", async () => {
    expect(ADA_TAG).toMatch(/^[0-9a-f]{16}$/);
    const ada = await (await call(req("GET", `${PROD}/api/me`, { cookie: await signIn() }))).json<{ user: Record<string, unknown> }>();
    // The same account keeps its tag when its email changes.
    const renamed = await signIn(PROD, claims({ email: "ada@new.example" }));
    const again = await (await call(req("GET", `${PROD}/api/me`, { cookie: renamed }))).json<{ user: Record<string, unknown> }>();
    expect(again.user.tag).toBe(ada.user.tag);
    const bob = await (await call(req("GET", `${PROD}/api/me`, { cookie: await signIn(PROD, claims({ sub: "999", email: "bob@example.com" })) }))).json<{ user: Record<string, unknown> }>();
    expect(bob.user.tag).not.toBe(ada.user.tag);
    expect(JSON.stringify([ada, again, bob])).not.toMatch(/1234567890|"999"/);
  });

  it("answers 401 with no cookie or an unknown one", async () => {
    const none = await call(req("GET", `${PROD}/api/me`));
    expect(none.status).toBe(401);
    expect(await none.json()).toEqual({ error: "signed_out" });
    expect(none.headers.get("Set-Cookie")).toBeNull();

    const unknown = await call(req("GET", `${PROD}/api/me`, { cookie: `__Host-woe_session=${"a".repeat(43)}` }));
    expect(unknown.status).toBe(401);
    expect(unknown.headers.get("Set-Cookie")).toContain("Max-Age=0");
  });

  it("ignores the dev cookie on https and the https cookie on localhost", async () => {
    const prodCookie = await signIn(PROD);
    const devCookie = prodCookie.replace("__Host-woe_session", "woe_session");
    expect((await call(req("GET", `${PROD}/api/me`, { cookie: devCookie }))).status).toBe(401);
    expect((await call(req("GET", `${LOCAL}/api/me`, { cookie: prodCookie }))).status).toBe(401);
  });

  it("treats an expired session as signed out and deletes it", async () => {
    const cookie = await signIn();
    const res = await call(req("GET", `${PROD}/api/me`, { cookie }), T0 + 30 * DAY);
    expect(res.status).toBe(401);
    expect(res.headers.get("Set-Cookie")).toMatch(/^__Host-woe_session=; .*Max-Age=0/);
    expect(await count("SELECT count(*) AS n FROM auth_sessions")).toBe(0);
  });

  it("renews the session after a day, sliding the 30-day expiry", async () => {
    const cookie = await signIn();
    const later = T0 + DAY + 1000;
    const res = await call(req("GET", `${PROD}/api/me`, { cookie }), later);
    expect(res.status).toBe(200);
    expect(cookiePair(res)).toBe(cookie); // same token, new Max-Age
    expect(res.headers.get("Set-Cookie")).toContain(`Max-Age=${30 * 24 * 60 * 60}`);
    const s = await env.DB.prepare("SELECT expires_at, renewed_at FROM auth_sessions").first();
    expect(s).toEqual({ expires_at: later + 30 * DAY, renewed_at: later });

    // Still signed in 50 days after first signing in, thanks to the renewal.
    expect((await call(req("GET", `${PROD}/api/me`, { cookie }), T0 + 25 * DAY)).status).toBe(200);
    expect((await call(req("GET", `${PROD}/api/me`, { cookie }), T0 + 50 * DAY)).status).toBe(200);
  });

  it("doesn't renew more than once a day", async () => {
    const cookie = await signIn();
    const res = await call(req("GET", `${PROD}/api/me`, { cookie }), T0 + DAY - 1000);
    expect(res.headers.get("Set-Cookie")).toBeNull();
    expect(await env.DB.prepare("SELECT renewed_at FROM auth_sessions").first("renewed_at")).toBe(T0);
  });
});

describe("DELETE /api/session (sign out)", () => {
  it("ends this session and clears the cookie", async () => {
    const cookie = await signIn();
    const res = await call(req("DELETE", `${PROD}/api/session`, { cookie }));
    expect(res.status).toBe(204);
    expect(res.headers.get("Set-Cookie")).toMatch(/^__Host-woe_session=; .*Max-Age=0/);
    expect(await count("SELECT count(*) AS n FROM auth_sessions")).toBe(0);
    expect((await call(req("GET", `${PROD}/api/me`, { cookie }))).status).toBe(401);
    expect(await count("SELECT count(*) AS n FROM users")).toBe(1); // signing out isn't deleting
  });

  it("only ends this device's session", async () => {
    const phone = await signIn();
    const laptop = await signIn();
    await call(req("DELETE", `${PROD}/api/session`, { cookie: phone }));
    expect((await call(req("GET", `${PROD}/api/me`, { cookie: laptop }))).status).toBe(200);
  });

  it("is fine when not signed in", async () => {
    expect((await call(req("DELETE", `${PROD}/api/session`))).status).toBe(204);
  });
});

describe("DELETE /api/me (delete account)", () => {
  it("deletes the user and every session, on every device", async () => {
    const phone = await signIn();
    const laptop = await signIn();
    await signIn(PROD, claims({ sub: "someone-else", email: "bob@example.com" }));

    const res = await call(req("DELETE", `${PROD}/api/me`, { cookie: phone }));
    expect(res.status).toBe(204);
    expect(res.headers.get("Set-Cookie")).toMatch(/Max-Age=0/);
    expect(await count("SELECT count(*) AS n FROM users WHERE id = ?", "1234567890")).toBe(0);
    expect(await count("SELECT count(*) AS n FROM auth_sessions WHERE user_id = ?", "1234567890")).toBe(0);
    expect((await call(req("GET", `${PROD}/api/me`, { cookie: laptop }))).status).toBe(401);
    // Other people are untouched.
    expect(await count("SELECT count(*) AS n FROM users")).toBe(1);
    expect(await count("SELECT count(*) AS n FROM auth_sessions")).toBe(1);
  });

  it("leaves nothing behind in any table that has a user_id column", async () => {
    // Guard for later PRs: a new table holding user data must be in USER_DATA_TABLES.
    const tables = await env.DB.prepare(
      `SELECT m.name AS name FROM sqlite_master m, pragma_table_info(m.name) p
       WHERE m.type = 'table' AND p.name = 'user_id' ORDER BY m.name`,
    ).all<{ name: string }>();
    const withUserId = tables.results.map((t) => t.name);
    expect(withUserId.length).toBeGreaterThan(0);
    expect([...USER_DATA_TABLES].sort()).toEqual(withUserId);

    const cookie = await signIn();
    await env.DB.prepare(
      "INSERT INTO runs (user_id, id, ended_at, local_date, goal_type, goal_amount, words, won, created_at) VALUES ('1234567890', 'r1', 0, '2026-12-14', 'words', 100, 120, 1, 0)",
    ).run();
    for (const t of withUserId) expect(await count(`SELECT count(*) AS n FROM ${t} WHERE user_id = ?`, "1234567890"), t).toBeGreaterThan(0);
    await call(req("DELETE", `${PROD}/api/me`, { cookie }));
    for (const t of withUserId) expect(await count(`SELECT count(*) AS n FROM ${t} WHERE user_id = ?`, "1234567890"), t).toBe(0);
  });

  it("answers 401 when signed out", async () => {
    const res = await call(req("DELETE", `${PROD}/api/me`));
    expect(res.status).toBe(401);
    expect(await res.json()).toEqual({ error: "signed_out" });
  });
});

describe("schema", () => {
  it("enforces foreign keys and cascades session deletes", async () => {
    await expect(
      env.DB.prepare("INSERT INTO auth_sessions (id, user_id, created_at, expires_at, renewed_at) VALUES ('x', 'nobody', 0, 0, 0)").run(),
    ).rejects.toThrow(/FOREIGN KEY/);
    await signIn();
    await env.DB.prepare(
      "INSERT INTO runs (user_id, id, ended_at, local_date, goal_type, goal_amount, words, won, created_at) VALUES ('1234567890', 'r1', 0, '2026-12-14', 'words', 100, 120, 1, 0)",
    ).run();
    await env.DB.prepare("DELETE FROM users").run();
    expect(await count("SELECT count(*) AS n FROM auth_sessions")).toBe(0);
    expect(await count("SELECT count(*) AS n FROM runs")).toBe(0);
  });

  it("keeps runs tied to a real user and refuses impossible values", async () => {
    const insert = (values: string) =>
      env.DB.prepare(`INSERT INTO runs (user_id, id, ended_at, local_date, goal_type, goal_amount, words, won, created_at) VALUES (${values})`).run();
    await expect(insert("'nobody', 'r1', 0, '2026-12-14', 'words', 100, 1, 1, 0")).rejects.toThrow(/FOREIGN KEY/);
    await signIn();
    for (const bad of [
      "'1234567890', 'r1', 0, '2026-12-14', 'pages', 100, 1, 1, 0",
      "'1234567890', 'r1', 0, '2026-12-14', 'words', 0, 1, 1, 0",
      "'1234567890', 'r1', 0, '2026-12-14', 'words', 100, -1, 1, 0",
      "'1234567890', 'r1', 0, '2026-12-14', 'words', 100, 1, 2, 0",
      "'1234567890', 'r1', 'soon', '2026-12-14', 'words', 100, 1, 1, 0",
    ])
      await expect(insert(bad), bad).rejects.toThrow(/CHECK|datatype/i);
    await insert("'1234567890', 'r1', 0, '2026-12-14', 'words', 100, 1, 1, 0");
    await expect(insert("'1234567890', 'r1', 0, '2026-12-14', 'words', 100, 1, 1, 0")).rejects.toThrow(/UNIQUE|PRIMARY/);
  });
});
