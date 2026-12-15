/**
 * Test helpers: a locally generated RS256 key pair stands in for Google's keys, so no test ever
 * calls Google. Tokens are signed here with the claims Google would send.
 */
import { env } from "cloudflare:test";
import { createLocalJWKSet, exportJWK, generateKeyPair, SignJWT, type JWTPayload, type JWTVerifyGetKey } from "jose";
import { GOOGLE_CLIENT_ID } from "../../shared/google";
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

/** Call the Worker with test keys and a fixed clock. */
export function call(request: Request, now = T0, e: Env = env): Promise<Response> {
  return handle(request, e, { getKey: testKeys, now: () => now });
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

/** "name=value" from a Set-Cookie header, for sending back. */
export function cookiePair(res: Response): string {
  const set = res.headers.get("Set-Cookie");
  if (!set) throw new Error("no Set-Cookie");
  return set.split(";")[0];
}

/** Sign in as the default test user and return the cookie to send back. */
export async function signIn(base = PROD, payload = claims(), now = T0): Promise<string> {
  const res = await call(req("POST", `${base}/api/session`, { body: { credential: await signToken(payload) } }), now);
  if (res.status !== 200) throw new Error(`sign-in failed: ${res.status} ${await res.text()}`);
  return cookiePair(res);
}

export async function count(sql: string, ...binds: unknown[]): Promise<number> {
  const row = await env.DB.prepare(sql).bind(...binds).first<{ n: number }>();
  return row?.n ?? 0;
}
