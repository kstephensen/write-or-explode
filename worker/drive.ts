/**
 * Google Drive for signed-in people. The Worker keeps Google's refresh token (encrypted, see
 * crypto.ts) and hands the browser short-lived drive.file access tokens, so Save to Drive never
 * opens a Google window. The refresh token never leaves the Worker.
 */
import type { DriveTokenResponse } from "../shared/api";
import { withUser } from "./auth";
import type { Handler } from "./context";
import { driveKey, open, seal } from "./crypto";
import { DriveTokenError, refreshAccessToken, revokeToken } from "./google";
import { error, json, noContent } from "./http";

/** Store (or replace) the person's refresh token. An earlier one isn't revoked: revoking would end the whole grant, new token included. */
export async function storeDriveToken(db: D1Database, key: CryptoKey, userId: string, refreshToken: string, scopes: string[], now: number): Promise<void> {
  const { iv, ciphertext } = await seal(key, userId, refreshToken);
  await db
    .prepare(
      `INSERT INTO drive_credentials (user_id, key_version, iv, ciphertext, scope, created_at, updated_at)
       VALUES (?1, 1, ?2, ?3, ?4, ?5, ?5)
       ON CONFLICT (user_id) DO UPDATE SET
         key_version = 1, iv = excluded.iv, ciphertext = excluded.ciphertext,
         scope = excluded.scope, updated_at = excluded.updated_at`,
    )
    .bind(userId, iv, ciphertext, scopes.join(" "), now)
    .run();
}

export async function hasDriveToken(db: D1Database, userId: string): Promise<boolean> {
  return (await db.prepare("SELECT 1 FROM drive_credentials WHERE user_id = ?").bind(userId).first()) !== null;
}

/** The stored refresh token, or null if there's none. One that won't decrypt (wrong key, tampered) is deleted. */
export async function loadDriveToken(db: D1Database, key: CryptoKey, userId: string): Promise<string | null> {
  const row = await db
    .prepare("SELECT iv, ciphertext FROM drive_credentials WHERE user_id = ?")
    .bind(userId)
    .first<{ iv: ArrayBuffer | number[]; ciphertext: ArrayBuffer | number[] }>();
  if (!row) return null;
  try {
    return await open(key, userId, { iv: new Uint8Array(row.iv), ciphertext: new Uint8Array(row.ciphertext) });
  } catch {
    console.error("drive token: stored token won't decrypt, deleting it");
    await deleteDriveRow(db, userId);
    return null;
  }
}

async function deleteDriveRow(db: D1Database, userId: string): Promise<void> {
  await db.prepare("DELETE FROM drive_credentials WHERE user_id = ?").bind(userId).run();
}

/** Revoke the person's grant with Google (best effort), then delete the stored token. */
export async function disconnectDriveFor(db: D1Database, env: Env, userId: string, fetchFn?: typeof fetch): Promise<void> {
  const key = await driveKey(env.DRIVE_TOKEN_KEY);
  const token = key ? await loadDriveToken(db, key, userId) : null;
  if (token) await revokeToken(token, fetchFn);
  await deleteDriveRow(db, userId);
}

/**
 * POST /api/drive/token: a fresh drive.file access token for the signed-in person.
 * 200 { access_token, expires_in } · 409 drive_not_connected (none stored, or Google revoked it:
 * the browser sends them to Google to allow Drive) · 502 google_unavailable · 503 not_configured.
 */
export const driveToken: Handler = withUser(async ({ env, db, deps }, { user }) => {
  const key = await driveKey(env.DRIVE_TOKEN_KEY);
  const secret = env.GOOGLE_CLIENT_SECRET;
  if (!key || !secret) return error(503, "not_configured");
  const refresh = await loadDriveToken(db, key, user.id);
  if (!refresh) return error(409, "drive_not_connected");
  try {
    const t = await refreshAccessToken(refresh, secret, deps.googleFetch);
    const body: DriveTokenResponse = { access_token: t.accessToken, expires_in: t.expiresIn };
    return json(body);
  } catch (e) {
    if (!(e instanceof DriveTokenError)) throw e;
    if (e.code === "revoked") {
      await deleteDriveRow(db, user.id);
      return error(409, "drive_not_connected");
    }
    console.error("drive token: Google didn't refresh it");
    return error(502, "google_unavailable");
  }
});

/** DELETE /api/drive: "Disconnect Google Drive". Revokes with Google, deletes the token. Always 204. */
export const disconnectDrive: Handler = withUser(async ({ env, db, deps }, { user }) => {
  await disconnectDriveFor(db, env, user.id, deps.googleFetch);
  return noContent();
});
