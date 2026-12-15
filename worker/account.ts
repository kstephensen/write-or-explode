/** The account endpoints: who am I, sign out, delete account. Sign-in is in oauth.ts. */
import type { MeResponse } from "../shared/api";
import { clearSessionCookie, cookieMode, deleteSessionByToken, getCurrentUser, readSessionToken, renewIfDue, sessionCookie, signedOut, withUser } from "./auth";
import type { Handler } from "./context";
import { disconnectDriveFor, hasDriveToken } from "./drive";
import { json, noContent } from "./http";
import { deleteUser, toPublicUser } from "./users";

/** GET /api/me: the signed-in person, or 401. Renews the session at most once a day. */
export const me: Handler = async ({ request, url, db, now }) => {
  const current = await getCurrentUser(request, db, now);
  if (!current) return signedOut(request);
  const mode = cookieMode(url)!;
  const renewed = await renewIfDue(db, current.session, now);
  const body: MeResponse = { user: { ...(await toPublicUser(current.user.id, current.user)), drive: await hasDriveToken(db, current.user.id) } };
  return json(body, 200, renewed ? { "Set-Cookie": sessionCookie(mode, current.token) } : undefined);
};

/** DELETE /api/session: sign out this device. Always 204. */
export const signOut: Handler = async ({ request, url, db }) => {
  const mode = cookieMode(url);
  const token = readSessionToken(request, mode);
  if (token) await deleteSessionByToken(db, token);
  return noContent(mode ? { "Set-Cookie": clearSessionCookie(mode) } : undefined);
};

/** DELETE /api/me: delete the account and everything stored for it, and revoke Drive with Google. */
export const deleteMe: Handler = withUser(async ({ url, env, db, deps }, { user }) => {
  await disconnectDriveFor(db, env, user.id, deps.googleFetch);
  await deleteUser(db, user.id);
  return noContent({ "Set-Cookie": clearSessionCookie(cookieMode(url)!) });
});
