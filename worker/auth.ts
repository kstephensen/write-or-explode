/**
 * Sign-in sessions: the cookie, the auth_sessions table, and getCurrentUser / withUser, which
 * any handler that needs the signed-in person uses.
 */
import type { Ctx, Handler } from "./context";
import { error, isLocalHost } from "./http";
import type { User } from "./users";

const DAY_MS = 24 * 60 * 60 * 1000;
/** Sessions last 30 days from the last renewal (sliding). */
export const SESSION_TTL_MS = 30 * DAY_MS;
/** /api/me pushes the expiry out at most once a day. */
export const RENEW_AFTER_MS = DAY_MS;

export interface CookieMode {
  name: string;
  secure: boolean;
}

/**
 * Production (https): `__Host-woe_session`, Secure, locked to the exact host. Local dev over
 * http://localhost: plain `woe_session` without Secure, because Safari has historically not kept
 * Secure cookies on http://localhost. Any other http request gets null: no session cookie is
 * ever set or read there.
 */
export function cookieMode(url: URL): CookieMode | null {
  if (url.protocol === "https:") return { name: "__Host-woe_session", secure: true };
  if (url.protocol === "http:" && isLocalHost(url.hostname)) return { name: "woe_session", secure: false };
  return null;
}

export function sessionCookie(mode: CookieMode, token: string, maxAgeMs = SESSION_TTL_MS): string {
  const parts = [`${mode.name}=${token}`, "Path=/", "HttpOnly", "SameSite=Lax", `Max-Age=${Math.floor(maxAgeMs / 1000)}`];
  if (mode.secure) parts.splice(2, 0, "Secure");
  return parts.join("; ");
}

export function clearSessionCookie(mode: CookieMode): string {
  return sessionCookie(mode, "", 0);
}

export function readSessionToken(request: Request, mode: CookieMode | null): string | null {
  if (!mode) return null;
  const header = request.headers.get("Cookie");
  if (!header) return null;
  for (const pair of header.split(";")) {
    const eq = pair.indexOf("=");
    if (eq < 0) continue;
    if (pair.slice(0, eq).trim() === mode.name) {
      const value = pair.slice(eq + 1).trim();
      return /^[A-Za-z0-9_-]{43}$/.test(value) ? value : null;
    }
  }
  return null;
}

/** 32 random bytes, base64url (43 characters). */
export function newToken(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(32));
  return btoa(String.fromCharCode(...bytes)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

/** The session's row id: SHA-256 of the token, hex. The token itself is never stored. */
export async function hashToken(token: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(token));
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

export interface Session {
  id: string;
  user_id: string;
  created_at: number;
  expires_at: number;
  renewed_at: number;
}

/** Start a session for the user and return its token (for the cookie). Also clears their expired sessions. */
export async function createSession(db: D1Database, userId: string, now: number): Promise<string> {
  const token = newToken();
  await db.batch([
    db.prepare("DELETE FROM auth_sessions WHERE user_id = ? AND expires_at <= ?").bind(userId, now),
    db
      .prepare("INSERT INTO auth_sessions (id, user_id, created_at, expires_at, renewed_at) VALUES (?, ?, ?, ?, ?)")
      .bind(await hashToken(token), userId, now, now + SESSION_TTL_MS, now),
  ]);
  return token;
}

export async function deleteSessionByToken(db: D1Database, token: string): Promise<void> {
  await db.prepare("DELETE FROM auth_sessions WHERE id = ?").bind(await hashToken(token)).run();
}

export interface CurrentUser {
  user: User;
  session: Session;
  /** The raw token from the cookie, to re-send it when the session is renewed. */
  token: string;
}

/**
 * The signed-in person for this request, or null. An expired session is deleted on the way.
 * Use this (or withUser) in any handler that needs to know who's asking.
 */
export async function getCurrentUser(request: Request, db: D1Database, now: number): Promise<CurrentUser | null> {
  const token = readSessionToken(request, cookieMode(new URL(request.url)));
  if (!token) return null;
  const id = await hashToken(token);
  const row = await db
    .prepare(
      `SELECT s.id AS s_id, s.user_id, s.created_at AS s_created_at, s.expires_at, s.renewed_at,
              u.id, u.email, u.name, u.picture, u.created_at, u.updated_at, u.last_login_at
       FROM auth_sessions s JOIN users u ON u.id = s.user_id
       WHERE s.id = ?`,
    )
    .bind(id)
    .first<Record<string, unknown>>();
  if (!row) return null;
  if ((row.expires_at as number) <= now) {
    await db.prepare("DELETE FROM auth_sessions WHERE id = ?").bind(id).run();
    return null;
  }
  return {
    token,
    session: {
      id,
      user_id: row.user_id as string,
      created_at: row.s_created_at as number,
      expires_at: row.expires_at as number,
      renewed_at: row.renewed_at as number,
    },
    user: {
      id: row.id as string,
      email: row.email as string,
      name: row.name as string | null,
      picture: row.picture as string | null,
      created_at: row.created_at as number,
      updated_at: row.updated_at as number,
      last_login_at: row.last_login_at as number,
    },
  };
}

/** Push the expiry out to 30 days from now, at most once a day. Returns true if it renewed. */
export async function renewIfDue(db: D1Database, session: Session, now: number): Promise<boolean> {
  if (now - session.renewed_at < RENEW_AFTER_MS) return false;
  await db
    .prepare("UPDATE auth_sessions SET expires_at = ?, renewed_at = ? WHERE id = ?")
    .bind(now + SESSION_TTL_MS, now, session.id)
    .run();
  return true;
}

/** 401, clearing the cookie if the request sent one (unknown or expired session). */
export function signedOut(request: Request): Response {
  const mode = cookieMode(new URL(request.url));
  const sent = mode && (request.headers.get("Cookie") ?? "").includes(`${mode.name}=`);
  return error(401, "signed_out", sent ? { "Set-Cookie": clearSessionCookie(mode) } : undefined);
}

/** Wrap a handler that needs a signed-in person. Without one it answers 401 signed_out. */
export function withUser(handler: (ctx: Ctx, current: CurrentUser) => Promise<Response>): Handler {
  return async (ctx) => {
    const current = await getCurrentUser(ctx.request, ctx.db, ctx.now);
    return current ? handler(ctx, current) : signedOut(ctx.request);
  };
}
