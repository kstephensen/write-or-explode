/**
 * Full-page sign-in with Google (the authorization code flow, redirect mode).
 *
 *   GET /api/auth/google?return=<origin>[&drive=1]
 *     Sets a short-lived state cookie (state, PKCE verifier, where to go back) and sends the
 *     browser to Google. drive=1 is "connect Drive": Save to Drive, signed in, before Drive was
 *     allowed (or after Google revoked it).
 *   GET /api/auth/google/callback?code&state | ?error&state
 *     Checks the state, exchanges the code, verifies the ID token, starts the session, stores the
 *     Drive refresh token, and sends the browser back to the app. Always a redirect, never JSON:
 *     problems come back as ?auth=<AuthResult> or ?drive=<DriveResult>.
 *
 * Sign-in asks for openid email profile and drive.file on one consent screen, with offline
 * access, so signing in once is enough for Save to Drive on every device.
 */
import { AUTH_CALLBACK_PATH, GOOGLE_CLIENT_ID, SIGN_IN_SCOPES, DRIVE_SCOPE, type AuthResult, type DriveResult } from "../shared/google";
import { cookieMode, createSession, deleteSessionByToken, getCurrentUser, newToken, readSessionToken, sessionCookie, type CookieMode } from "./auth";
import type { Ctx, Handler } from "./context";
import { driveKey } from "./crypto";
import { hasDriveToken, storeDriveToken } from "./drive";
import { exchangeCode, GOOGLE_AUTH_URL, SignInError, verifyGoogleIdToken, type SignInErrorCode } from "./google";
import { error, isLocalHost, redirect } from "./http";
import { upsertUser } from "./users";

/** How long the round trip to Google may take. */
export const STATE_TTL_MS = 10 * 60 * 1000;

/** What the state cookie carries. HttpOnly: the page never sees it. */
export interface OAuthState {
  /** state: 32 random bytes, base64url */
  s: string;
  /** PKCE code_verifier */
  v: string;
  /** the app origin to go back to */
  r: string;
  /** the redirect_uri sent to Google (the exchange must repeat it exactly) */
  u: string;
  /** 1: connecting Drive from Save to Drive */
  d: 0 | 1;
  /** 1: already sent back once with prompt=consent to get a refresh token */
  c: 0 | 1;
  /** issued, unix ms */
  t: number;
}

export function stateCookieName(mode: CookieMode): string {
  return mode.secure ? "__Host-woe_oauth" : "woe_oauth";
}

function stateCookie(mode: CookieMode, value: string, maxAgeS: number): string {
  const parts = [`${stateCookieName(mode)}=${value}`, "Path=/", "HttpOnly", "SameSite=Lax", `Max-Age=${maxAgeS}`];
  if (mode.secure) parts.splice(2, 0, "Secure");
  return parts.join("; ");
}

const b64url = (bytes: Uint8Array) => btoa(String.fromCharCode(...bytes)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");

function encodeState(st: OAuthState): string {
  return b64url(new TextEncoder().encode(JSON.stringify(st)));
}

function decodeState(value: string): OAuthState | null {
  try {
    const bin = atob(value.replace(/-/g, "+").replace(/_/g, "/"));
    const st = JSON.parse(new TextDecoder().decode(Uint8Array.from(bin, (c) => c.charCodeAt(0)))) as Partial<OAuthState>;
    if (typeof st.s !== "string" || typeof st.v !== "string" || typeof st.r !== "string" || typeof st.u !== "string" || typeof st.t !== "number") return null;
    return { s: st.s, v: st.v, r: st.r, u: st.u, d: st.d === 1 ? 1 : 0, c: st.c === 1 ? 1 : 0, t: st.t };
  } catch {
    return null;
  }
}

function readStateCookie(request: Request, mode: CookieMode): OAuthState | null {
  const name = stateCookieName(mode);
  for (const pair of (request.headers.get("Cookie") ?? "").split(";")) {
    const eq = pair.indexOf("=");
    if (eq > 0 && pair.slice(0, eq).trim() === name) {
      const value = pair.slice(eq + 1).trim();
      return value.length <= 2048 && /^[A-Za-z0-9_-]+$/.test(value) ? decodeState(value) : null;
    }
  }
  return null;
}

function sameString(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

async function pkceChallenge(verifier: string): Promise<string> {
  return b64url(new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(verifier))));
}

/**
 * Where to send the browser back to. Only an origin, never a path: this request's own origin,
 * or in local dev any http://localhost origin (the Vite dev server on :5173 proxies to :8787).
 * Anything else falls back to this request's origin, so this is never an open redirect.
 */
export function safeReturn(url: URL, value: string | null): string {
  if (!value) return url.origin;
  if (value === url.origin) return value;
  if (isLocalHost(url.hostname)) {
    try {
      const o = new URL(value);
      if (o.protocol === "http:" && isLocalHost(o.hostname) && o.origin === value) return value;
    } catch {
      // fall through
    }
  }
  return url.origin;
}

function back(origin: string, param: { auth?: AuthResult; drive?: DriveResult } = {}): string {
  const u = new URL("/", origin);
  if (param.auth) u.searchParams.set("auth", param.auth);
  if (param.drive) u.searchParams.set("drive", param.drive);
  return u.toString();
}

async function googleRedirect(mode: CookieMode, st: OAuthState, opts: { prompt: string; loginHint?: string }, extraCookies: string[] = []): Promise<Response> {
  const auth = new URL(GOOGLE_AUTH_URL);
  const p = auth.searchParams;
  p.set("client_id", GOOGLE_CLIENT_ID);
  p.set("redirect_uri", st.u);
  p.set("response_type", "code");
  p.set("scope", SIGN_IN_SCOPES);
  p.set("access_type", "offline");
  p.set("include_granted_scopes", "true");
  p.set("state", st.s);
  p.set("code_challenge", await pkceChallenge(st.v));
  p.set("code_challenge_method", "S256");
  p.set("prompt", opts.prompt);
  if (opts.loginHint) p.set("login_hint", opts.loginHint);
  return redirect(auth.toString(), [...extraCookies, stateCookie(mode, encodeState(st), STATE_TTL_MS / 1000)]);
}

/** GET /api/auth/google: off to Google. */
export const startAuth: Handler = async ({ request, url, env, db, now }) => {
  const mode = cookieMode(url);
  if (!mode) return error(403, "insecure");
  const returnTo = safeReturn(url, url.searchParams.get("return"));
  if (!env.GOOGLE_CLIENT_SECRET) return redirect(back(returnTo, { auth: "unavailable" }));
  const drive = url.searchParams.get("drive") === "1";
  const st: OAuthState = { s: newToken(), v: newToken(), r: returnTo, u: url.origin + AUTH_CALLBACK_PATH, d: drive ? 1 : 0, c: 0, t: now };
  if (!drive) return googleRedirect(mode, st, { prompt: "select_account" });
  // Connecting Drive: straight to the consent screen for the account that's signed in.
  // prompt=consent makes Google send a new refresh token.
  const current = await getCurrentUser(request, db, now);
  return googleRedirect(mode, st, { prompt: "consent", loginHint: current?.user.email });
};

const SIGN_IN_RESULT: Record<SignInErrorCode, AuthResult> = {
  invalid_token: "failed",
  email_unverified: "unverified",
  google_unavailable: "unavailable",
};

/** GET /api/auth/google/callback: back from Google. */
export const authCallback: Handler = async (ctx) => {
  const { request, url } = ctx;
  const mode = cookieMode(url);
  if (!mode) return error(403, "insecure");
  const clear = stateCookie(mode, "", 0);
  const st = readStateCookie(request, mode);
  const state = url.searchParams.get("state");
  // No cookie, a different state, or too old: a forged or replayed callback. Google isn't called.
  if (!st || !state || !sameString(st.s, state) || ctx.now - st.t > STATE_TTL_MS || ctx.now < st.t - 60_000) {
    return redirect(back(safeReturn(url, st?.r ?? null), { auth: "failed" }), [clear]);
  }
  const returnTo = safeReturn(url, st.r);
  try {
    return await finishSignIn(ctx, mode, st, returnTo, clear);
  } catch (e) {
    console.error("sign-in callback failed:", e instanceof Error ? e.message : String(e));
    return redirect(back(returnTo, { auth: "failed" }), [clear]);
  }
};

async function finishSignIn({ request, url, env, db, deps, now }: Ctx, mode: CookieMode, st: OAuthState, returnTo: string, clear: string): Promise<Response> {
  const googleError = url.searchParams.get("error");
  if (googleError) {
    // access_denied: they pressed Cancel on Google's screen.
    const denied = googleError === "access_denied";
    if (st.d) return redirect(back(returnTo, { drive: denied ? "denied" : "failed" }), [clear]);
    return redirect(back(returnTo, { auth: denied ? "denied" : "failed" }), [clear]);
  }
  const code = url.searchParams.get("code");
  if (!code || code.length > 2048) return redirect(back(returnTo, { auth: "failed" }), [clear]);
  if (!env.GOOGLE_CLIENT_SECRET) return redirect(back(returnTo, { auth: "unavailable" }), [clear]);

  let tokens, profile;
  try {
    tokens = await exchangeCode(code, st.u, st.v, env.GOOGLE_CLIENT_SECRET, deps.googleFetch);
    profile = await verifyGoogleIdToken(tokens.idToken, deps.getKey, new Date(now));
  } catch (e) {
    if (e instanceof SignInError) return redirect(back(returnTo, { auth: SIGN_IN_RESULT[e.code] }), [clear]);
    throw e;
  }

  await upsertUser(db, profile, now);
  const previous = readSessionToken(request, mode);
  if (previous) await deleteSessionByToken(db, previous);
  const session = sessionCookie(mode, await createSession(db, profile.sub, now));

  // Drive: keep Google's refresh token, if they allowed Drive and we can encrypt it.
  const driveGranted = tokens.scopes.includes(DRIVE_SCOPE);
  const key = await driveKey(env.DRIVE_TOKEN_KEY);
  let connected = false;
  if (driveGranted && key) {
    if (tokens.refreshToken) {
      await storeDriveToken(db, key, profile.sub, tokens.refreshToken, tokens.scopes, now);
      connected = true;
    } else if (await hasDriveToken(db, profile.sub)) {
      connected = true; // Google only sends a refresh token on first consent: the stored one still works.
    } else if (!st.c) {
      // Drive allowed before (an older grant), but nothing stored: once, ask again with
      // prompt=consent, which makes Google send a refresh token. Already signed in by now.
      const again: OAuthState = { ...st, s: newToken(), v: newToken(), c: 1, t: now };
      return googleRedirect(mode, again, { prompt: "consent", loginHint: profile.email }, [session]);
    }
  } else if (driveGranted && !key) {
    console.error("sign-in: DRIVE_TOKEN_KEY is missing or invalid, Drive token not stored");
  }

  const result = st.d ? { drive: (connected ? "connected" : driveGranted ? "failed" : "denied") as DriveResult } : {};
  return redirect(back(returnTo, result), [session, clear]);
}
