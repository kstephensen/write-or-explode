/** The account endpoints: sign in, who am I, sign out, delete account. */
import {
  clearSessionCookie,
  cookieMode,
  createSession,
  deleteSessionByToken,
  getCurrentUser,
  readSessionToken,
  renewIfDue,
  sessionCookie,
  signedOut,
  withUser,
} from "./auth";
import type { Handler } from "./context";
import { SignInError, verifyGoogleIdToken, type SignInErrorCode } from "./google";
import { error, json, noContent, readJson } from "./http";
import { deleteUser, toPublicUser, upsertUser } from "./users";

/** An ID token is ~1–2 KB. */
const MAX_BODY_BYTES = 16 * 1024;

const SIGN_IN_STATUS: Record<SignInErrorCode, number> = {
  invalid_token: 401,
  email_unverified: 401,
  google_unavailable: 502,
};

/** POST /api/session { credential }: verify Google's ID token, upsert the user, start a session. */
export const signIn: Handler = async ({ request, url, db, deps, now }) => {
  const mode = cookieMode(url);
  if (!mode) return error(403, "insecure");

  const body = await readJson(request, MAX_BODY_BYTES);
  if (body instanceof Response) return body;
  const credential = (body.value as { credential?: unknown } | null)?.credential;
  if (typeof credential !== "string" || credential.length === 0) return error(400, "bad_request");

  let profile;
  try {
    profile = await verifyGoogleIdToken(credential, deps.getKey, new Date(now));
  } catch (e) {
    if (e instanceof SignInError) return error(SIGN_IN_STATUS[e.code], e.code);
    throw e;
  }

  await upsertUser(db, profile, now);
  const previous = readSessionToken(request, mode);
  if (previous) await deleteSessionByToken(db, previous);
  const token = await createSession(db, profile.sub, now);
  return json({ user: toPublicUser(profile) }, 200, { "Set-Cookie": sessionCookie(mode, token) });
};

/** GET /api/me: the signed-in person, or 401. Renews the session at most once a day. */
export const me: Handler = async ({ request, url, db, now }) => {
  const current = await getCurrentUser(request, db, now);
  if (!current) return signedOut(request);
  const mode = cookieMode(url)!;
  const renewed = await renewIfDue(db, current.session, now);
  return json({ user: toPublicUser(current.user) }, 200, renewed ? { "Set-Cookie": sessionCookie(mode, current.token) } : undefined);
};

/** DELETE /api/session: sign out this device. Always 204. */
export const signOut: Handler = async ({ request, url, db }) => {
  const mode = cookieMode(url);
  const token = readSessionToken(request, mode);
  if (token) await deleteSessionByToken(db, token);
  return noContent(mode ? { "Set-Cookie": clearSessionCookie(mode) } : undefined);
};

/** DELETE /api/me: delete the account and everything stored for it. */
export const deleteMe: Handler = withUser(async ({ url, db }, { user }) => {
  await deleteUser(db, user.id);
  return noContent({ "Set-Cookie": clearSessionCookie(cookieMode(url)!) });
});
