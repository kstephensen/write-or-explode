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
import { exchangeCode, SignInError, verifyGoogleIdToken, type SignInErrorCode } from "./google";
import { error, json, noContent, readJson } from "./http";
import { deleteUser, toPublicUser, upsertUser } from "./users";

/** A code is ~100 bytes. */
const MAX_BODY_BYTES = 4 * 1024;

const SIGN_IN_STATUS: Record<SignInErrorCode, number> = {
  invalid_token: 401,
  email_unverified: 401,
  google_unavailable: 502,
};

/**
 * POST /api/session { code }: exchange the code from Google's sign-in popup, verify the ID
 * token that comes back, upsert the user and start a session.
 */
export const signIn: Handler = async ({ request, url, env, db, deps, now }) => {
  const mode = cookieMode(url);
  if (!mode) return error(403, "insecure");
  const secret = env.GOOGLE_CLIENT_SECRET;
  if (!secret) return error(503, "not_configured");
  // Google's code-model guide: in popup mode, require this header (on top of guardMutation).
  if (request.headers.get("X-Requested-With") !== "XMLHttpRequest") return error(403, "bad_origin");

  const body = await readJson(request, MAX_BODY_BYTES);
  if (body instanceof Response) return body;
  const code = (body.value as { code?: unknown } | null)?.code;
  if (typeof code !== "string" || code.length === 0 || code.length > 1024) return error(400, "bad_request");

  let profile;
  try {
    // guardMutation has checked Origin: it's the page that opened the popup.
    const idToken = await exchangeCode(code, request.headers.get("Origin")!, secret, deps.googleFetch);
    profile = await verifyGoogleIdToken(idToken, deps.getKey, new Date(now));
  } catch (e) {
    if (e instanceof SignInError) return error(SIGN_IN_STATUS[e.code], e.code);
    throw e;
  }

  await upsertUser(db, profile, now);
  const previous = readSessionToken(request, mode);
  if (previous) await deleteSessionByToken(db, previous);
  const token = await createSession(db, profile.sub, now);
  return json({ user: await toPublicUser(profile.sub, profile) }, 200, { "Set-Cookie": sessionCookie(mode, token) });
};

/** GET /api/me: the signed-in person, or 401. Renews the session at most once a day. */
export const me: Handler = async ({ request, url, db, now }) => {
  const current = await getCurrentUser(request, db, now);
  if (!current) return signedOut(request);
  const mode = cookieMode(url)!;
  const renewed = await renewIfDue(db, current.session, now);
  return json({ user: await toPublicUser(current.user.id, current.user) }, 200, renewed ? { "Set-Cookie": sessionCookie(mode, current.token) } : undefined);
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
