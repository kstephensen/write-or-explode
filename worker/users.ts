/** The users table: upsert on sign-in, delete everything on account deletion. */
import type { GoogleProfile } from "./google";

export interface User {
  id: string;
  email: string;
  name: string | null;
  picture: string | null;
  created_at: number;
  updated_at: number;
  last_login_at: number;
}

/** What the browser gets: no internal id, no Google sub. */
export interface PublicUser {
  name: string | null;
  email: string;
  picture: string | null;
  /** Stable, opaque account tag (see accountTag). The browser keys its synced stats by it. */
  tag: string;
}

/**
 * A stable, opaque tag for the account: the first 16 hex characters of SHA-256 of a fixed
 * prefix plus the user's id. It never changes for an account (unlike the email), and it
 * doesn't reveal the Google sub.
 */
export async function accountTag(userId: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(`woe-account-tag:${userId}`));
  return [...new Uint8Array(digest.slice(0, 8))].map((b) => b.toString(16).padStart(2, "0")).join("");
}

export async function toPublicUser(userId: string, u: Pick<User, "name" | "email" | "picture">): Promise<PublicUser> {
  return { name: u.name, email: u.email, picture: u.picture, tag: await accountTag(userId) };
}

/** Create the user, or refresh their profile from Google on every sign-in. */
export async function upsertUser(db: D1Database, p: GoogleProfile, now: number): Promise<void> {
  await db
    .prepare(
      `INSERT INTO users (id, email, name, picture, created_at, updated_at, last_login_at)
       VALUES (?1, ?2, ?3, ?4, ?5, ?5, ?5)
       ON CONFLICT (id) DO UPDATE SET
         email = excluded.email, name = excluded.name, picture = excluded.picture,
         updated_at = excluded.updated_at, last_login_at = excluded.last_login_at`,
    )
    .bind(p.sub, p.email, p.name, p.picture, now)
    .run();
}

/**
 * Every table with a user_id column. Account deletion empties each of them for the user, in
 * addition to ON DELETE CASCADE. A test checks this list against the real schema, so a new
 * table that stores user data (stats sync, the feed) fails the tests until it's added here.
 */
export const USER_DATA_TABLES = ["auth_sessions", "drive_credentials", "runs"] as const;

/** Delete the user and all their data, in one batch (D1 runs a batch as a transaction). */
export async function deleteUser(db: D1Database, userId: string): Promise<void> {
  await db.batch([
    ...USER_DATA_TABLES.map((t) => db.prepare(`DELETE FROM ${t} WHERE user_id = ?`).bind(userId)),
    db.prepare("DELETE FROM users WHERE id = ?").bind(userId),
  ]);
}
