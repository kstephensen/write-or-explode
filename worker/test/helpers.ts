/**
 * Test helpers: a locally generated RS256 key pair stands in for Google's keys, so no test ever
 * calls Google. Tokens are signed here with the claims Google would send.
 */
import { env } from "cloudflare:test";
import { createLocalJWKSet, exportJWK, generateKeyPair, SignJWT, type JWTPayload, type JWTVerifyGetKey } from "jose";
import { DRIVE_SCOPE, GOOGLE_CLIENT_ID, SIGN_IN_SCOPES } from "../../shared/google";
import { GOOGLE_REVOKE_URL, GOOGLE_TOKEN_URL } from "../google";
import type { Deps } from "../context";
import { handle } from "../index";

export const KID = "test-key-1";
const pair = await generateKeyPair("RS256", { extractable: true });
const jwk = { ...(await exportJWK(pair.publicKey)), kid: KID, alg: "RS256", use: "sig" };
export const testKeys: JWTVerifyGetKey = createLocalJWKSet({ keys: [jwk] });
export const otherKeyPair = await generateKeyPair("RS256", { extractable: true });

/** 2026-12-14 12:00 UTC */
export const T0 = Date.UTC(2026, 11, 14, 12);
export const DAY = 24 * 60 * 60 * 1000;

export const PROD = "https://writeorexplode.com";

export function claims(over: JWTPayload = {}, now = T0): JWTPayload {
  return {
    iss: "https://accounts.google.com",
    aud: GOOGLE_CLIENT_ID,
    sub: "1234567890",
    email: "ada@example.com",
    email_verified: true,
    name: "Ada Lovelace",
    picture: "https://lh3.googleusercontent.com/a/ada",
    iat: Math.floor(now / 1000),
    exp: Math.floor(now / 1000) + 3600,
    ...over,
  };
}

export async function signToken(payload: JWTPayload = claims(), opts: { key?: CryptoKey; kid?: string } = {}): Promise<string> {
  return new SignJWT(payload)
    .setProtectedHeader({ alg: "RS256", kid: opts.kid ?? KID, typ: "JWT" })
    .sign(opts.key ?? pair.privateKey);
}

/** Everything the fake Google received, oldest first: the URL and the form it was sent. */
export const googleRequests: { url: string; form: URLSearchParams }[] = [];

interface IssuedCode {
  idToken: string;
  scope: string;
  refreshToken: string | null;
  challenge: string | null;
  redirectUri: string | null;
}
const codes = new Map<string, IssuedCode>();
let codeCount = 0;

/** Set to make the fake /revoke fail. */
export const fakeGoogleState = { revokeFails: false };

export function resetFakeGoogle(): void {
  googleRequests.length = 0;
  codes.clear();
  fakeGoogleState.revokeFails = false;
}

/**
 * Make a code the fake token endpoint will accept once, as Google would after the consent screen.
 * challenge and redirectUri, when given, are checked against code_verifier and redirect_uri.
 */
export function issueCode(c: Partial<IssuedCode> & { idToken: string }): string {
  const code = `code-${++codeCount}`;
  codes.set(code, { scope: SIGN_IN_SCOPES, refreshToken: `rt-${codeCount}`, challenge: null, redirectUri: null, ...c });
  return code;
}

async function sha256url(s: string): Promise<string> {
  const d = new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(s)));
  return btoa(String.fromCharCode(...d)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

/**
 * A stand-in for Google's token and revoke endpoints.
 * Codes: from issueCode; "used" is refused like a spent code; "down" is an outage.
 * Refresh tokens: "rt-revoked…" is refused (invalid_grant), "rt-down…" is an outage,
 * "rt-nodrive…" comes back without the Drive scope; anything else gets `at:<refresh token>`.
 */
export const fakeGoogle: typeof fetch = async (input, init) => {
  const url = String(input instanceof Request ? input.url : input);
  const form = new URLSearchParams(String(init?.body));
  googleRequests.push({ url, form });
  const reply = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
  if (url === GOOGLE_REVOKE_URL) return fakeGoogleState.revokeFails ? reply(503, { error: "unavailable" }) : reply(200, {});
  if (url !== GOOGLE_TOKEN_URL) return reply(404, { error: "not_found" });
  if (form.get("client_secret") !== "test-secret") return reply(401, { error: "invalid_client" });

  if (form.get("grant_type") === "refresh_token") {
    const rt = form.get("refresh_token") ?? "";
    if (rt.startsWith("rt-revoked")) return reply(400, { error: "invalid_grant" });
    if (rt.startsWith("rt-down")) return reply(503, { error: "unavailable" });
    const scope = rt.startsWith("rt-nodrive") ? "openid" : DRIVE_SCOPE;
    return reply(200, { access_token: `at:${rt}`, expires_in: 3599, scope, token_type: "Bearer" });
  }

  const code = form.get("code") ?? "";
  if (code === "down") return reply(503, { error: "unavailable" });
  const issued = codes.get(code);
  codes.delete(code); // single use
  if (!issued) return reply(400, { error: "invalid_grant" });
  if (issued.redirectUri && form.get("redirect_uri") !== issued.redirectUri) return reply(400, { error: "redirect_uri_mismatch" });
  if (issued.challenge && (await sha256url(form.get("code_verifier") ?? "")) !== issued.challenge) return reply(400, { error: "invalid_grant" });
  const body: Record<string, unknown> = { access_token: "ignored", id_token: issued.idToken, scope: issued.scope, token_type: "Bearer", expires_in: 3599 };
  if (issued.refreshToken) body.refresh_token = issued.refreshToken;
  return reply(200, body);
};

/** Call the Worker with test keys, a fake Google and a fixed clock. `extra` overrides any of them. */
export function call(request: Request, now = T0, e: Env = env, extra: Partial<Deps> = {}): Promise<Response> {
  return handle(request, e, { getKey: testKeys, googleFetch: fakeGoogle, now: () => now, ...extra });
}

interface Opts {
  origin?: string | null;
  cookie?: string;
  body?: unknown;
  contentType?: string | null;
  headers?: Record<string, string>;
}

export function req(method: string, url: string, opts: Opts = {}): Request {
  const headers = new Headers(opts.headers);
  const origin = opts.origin === undefined ? new URL(url).origin : opts.origin;
  if (origin !== null) headers.set("Origin", origin);
  if (opts.cookie) headers.set("Cookie", opts.cookie);
  let body: string | undefined;
  if (opts.body !== undefined) {
    body = typeof opts.body === "string" ? opts.body : JSON.stringify(opts.body);
    if (opts.contentType !== null) headers.set("Content-Type", opts.contentType ?? "application/json");
  }
  return new Request(url, { method, headers, body });
}

/** "name=value" of the cookie the response sets (the session cookie if it sets several), for sending back. */
export function cookiePair(res: Response, name = /woe_session=/): string {
  const all = res.headers.getSetCookie();
  if (all.length === 0) throw new Error("no Set-Cookie");
  return (all.find((c) => name.test(c)) ?? all[0]).split(";")[0];
}

/** The Set-Cookie header for one cookie, or undefined. */
export function setCookie(res: Response, name: RegExp): string | undefined {
  return res.headers.getSetCookie().find((c) => name.test(c));
}

/** GET a page the browser navigates to (no Origin, like a link). */
export function nav(url: string, cookie?: string): Request {
  return req("GET", url, { origin: null, cookie });
}

export interface FlowOpts {
  payload?: JWTPayload;
  /** What Google says was granted. Default: everything sign-in asks for. */
  scope?: string;
  /** null: Google sends no refresh token. Default: a fresh one. */
  refreshToken?: string | null;
  now?: number;
  /** Cookies the browser already has (a session). */
  cookie?: string;
  drive?: boolean;
  returnTo?: string;
}

/**
 * The whole full-page sign-in: GET /api/auth/google, "Google" issues a code bound to the PKCE
 * challenge and redirect_uri from that redirect, then GET the callback with the state cookie.
 * Follows one bounce back to Google (prompt=consent) the same way. Returns the final response.
 */
export async function signInFlow(base = PROD, o: FlowOpts = {}): Promise<{ start: Response; callback: Response; bounced: boolean }> {
  const now = o.now ?? T0;
  const q = new URLSearchParams({ return: o.returnTo ?? base });
  if (o.drive) q.set("drive", "1");
  const start = await call(nav(`${base}/api/auth/google?${q}`, o.cookie), now);
  if (start.status !== 302) throw new Error(`start failed: ${start.status} ${await start.text()}`);
  let location = new URL(start.headers.get("Location")!);
  let stateCookie = cookiePair(start, /woe_oauth=/);
  let cookies = o.cookie;
  const idToken = await signToken(o.payload ?? claims({}, now));
  let bounced = false;
  for (;;) {
    if (location.origin + location.pathname !== GOOGLE_AUTH) throw new Error(`not sent to Google: ${location}`);
    const p = location.searchParams;
    const code = issueCode({
      idToken,
      scope: o.scope ?? SIGN_IN_SCOPES,
      // After prompt=consent, Google always sends a refresh token.
      ...(o.refreshToken === undefined || bounced ? {} : { refreshToken: o.refreshToken }),
      challenge: p.get("code_challenge"),
      redirectUri: p.get("redirect_uri"),
    });
    const cb = new URL(p.get("redirect_uri")!);
    cb.search = new URLSearchParams({ code, state: p.get("state")! }).toString();
    const callback = await call(nav(cb.toString(), [cookies, stateCookie].filter(Boolean).join("; ")), now);
    const next = callback.headers.get("Location") ?? "";
    if (callback.status === 302 && next.startsWith(GOOGLE_AUTH) && !bounced) {
      bounced = true;
      location = new URL(next);
      stateCookie = cookiePair(callback, /woe_oauth=/);
      cookies = cookiePair(callback);
      continue;
    }
    return { start, callback, bounced };
  }
}

const GOOGLE_AUTH = "https://accounts.google.com/o/oauth2/v2/auth";

/** Sign in as the default test user (Drive allowed) and return the session cookie to send back. */
export async function signIn(base = PROD, payload = claims(), now = T0, o: FlowOpts = {}): Promise<string> {
  const { callback } = await signInFlow(base, { payload, now, ...o });
  const location = callback.headers.get("Location") ?? "";
  if (callback.status !== 302 || location.includes("auth=")) throw new Error(`sign-in failed: ${callback.status} ${location}`);
  return cookiePair(callback);
}

export async function count(sql: string, ...binds: unknown[]): Promise<number> {
  const row = await env.DB.prepare(sql).bind(...binds).first<{ n: number }>();
  return row?.n ?? 0;
}
