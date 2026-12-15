/**
 * Google's OAuth endpoints, from the Worker: exchange a sign-in code for tokens and verify the ID
 * token, refresh a Drive access token, and revoke a grant.
 */
import { createRemoteJWKSet, errors, jwtVerify, type JWTVerifyGetKey } from "jose";
import { DRIVE_SCOPE, GOOGLE_CLIENT_ID } from "../shared/google";

export const GOOGLE_JWKS_URL = "https://www.googleapis.com/oauth2/v3/certs";
/** Google documents both forms. */
export const GOOGLE_ISSUERS = ["accounts.google.com", "https://accounts.google.com"];

/**
 * Google's signing keys. Created once per isolate, so jose's cache (10 minutes, refetched on an
 * unknown key id after a 30 s cooldown) lasts across requests.
 */
export const googleKeys: JWTVerifyGetKey = createRemoteJWKSet(new URL(GOOGLE_JWKS_URL));

export interface GoogleProfile {
  sub: string;
  email: string;
  name: string | null;
  picture: string | null;
}

export type SignInErrorCode = "invalid_token" | "email_unverified" | "google_unavailable";

export const GOOGLE_AUTH_URL = "https://accounts.google.com/o/oauth2/v2/auth";
export const GOOGLE_TOKEN_URL = "https://oauth2.googleapis.com/token";
export const GOOGLE_REVOKE_URL = "https://oauth2.googleapis.com/revoke";

export class SignInError extends Error {
  constructor(readonly code: SignInErrorCode) {
    super(code);
  }
}

/** jose errors that mean "this token isn't valid", rather than "we couldn't check it". */
const INVALID_TOKEN_ERRORS = [
  errors.JWTClaimValidationFailed,
  errors.JWTExpired,
  errors.JWSSignatureVerificationFailed,
  errors.JWSInvalid,
  errors.JWTInvalid,
  errors.JOSEAlgNotAllowed,
  errors.JOSENotSupported,
  errors.JWKSNoMatchingKey,
  errors.JWKSMultipleMatchingKeys,
];

/**
 * Checks the signature against Google's keys (RS256 only), `iss`, `aud` (our client ID), `exp`,
 * that the token was issued in the last 10 minutes, and `email_verified`. Throws SignInError.
 */
export async function verifyGoogleIdToken(
  token: string,
  getKey: JWTVerifyGetKey,
  now: Date = new Date(),
): Promise<GoogleProfile> {
  let payload;
  try {
    ({ payload } = await jwtVerify(token, getKey, {
      algorithms: ["RS256"],
      issuer: GOOGLE_ISSUERS,
      audience: GOOGLE_CLIENT_ID,
      clockTolerance: 60,
      maxTokenAge: "10 minutes",
      requiredClaims: ["sub", "email", "exp"],
      currentDate: now,
    }));
  } catch (e) {
    if (INVALID_TOKEN_ERRORS.some((E) => e instanceof E)) throw new SignInError("invalid_token");
    throw new SignInError("google_unavailable"); // key fetch failed, timed out or returned junk
  }

  const { sub, email } = payload;
  if (typeof sub !== "string" || sub.length === 0 || sub.length > 255) throw new SignInError("invalid_token");
  if (typeof email !== "string" || email.length === 0 || email.length > 320) throw new SignInError("invalid_token");
  if (payload.email_verified !== true) throw new SignInError("email_unverified");

  const name = typeof payload.name === "string" ? payload.name.trim().slice(0, 200) || null : null;
  return { sub, email, name, picture: httpsUrl(payload.picture) };
}

function httpsUrl(value: unknown): string | null {
  if (typeof value !== "string" || value.length > 2048) return null;
  try {
    return new URL(value).protocol === "https:" ? value : null;
  } catch {
    return null;
  }
}

export interface CodeTokens {
  idToken: string;
  /** Only on the first consent with access_type=offline, or with prompt=consent. */
  refreshToken: string | null;
  /** The scopes the person actually granted (they can untick Drive). */
  scopes: string[];
}

async function postForm(url: string, form: Record<string, string>, fetchFn: typeof fetch): Promise<{ res: Response; body: Record<string, unknown> | null }> {
  const res = await fetchFn(url, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams(form),
    signal: AbortSignal.timeout(10_000),
  });
  const body = (await res.json().catch(() => null)) as Record<string, unknown> | null;
  return { res, body };
}

/**
 * Exchange the code Google sent to our callback for tokens. redirect_uri must be the callback
 * URL the authorization request used. This is the flow in Google's guide for web server apps:
 * the client secret is what proves the code is ours, so PKCE isn't used.
 */
export async function exchangeCode(
  code: string,
  redirectUri: string,
  clientSecret: string,
  fetchFn: typeof fetch = fetch,
): Promise<CodeTokens> {
  let reply;
  try {
    reply = await postForm(
      GOOGLE_TOKEN_URL,
      { code, client_id: GOOGLE_CLIENT_ID, client_secret: clientSecret, redirect_uri: redirectUri, grant_type: "authorization_code" },
      fetchFn,
    );
  } catch {
    throw new SignInError("google_unavailable");
  }
  const { res, body } = reply;
  if (res.ok && typeof body?.id_token === "string") {
    return {
      idToken: body.id_token,
      refreshToken: typeof body.refresh_token === "string" && body.refresh_token ? body.refresh_token : null,
      scopes: typeof body.scope === "string" ? body.scope.split(" ").filter(Boolean) : [],
    };
  }
  // invalid_grant: a used, expired or made-up code. Anything else 4xx: not a code we can use.
  if (res.status >= 400 && res.status < 500) throw new SignInError("invalid_token");
  throw new SignInError("google_unavailable");
}

/** "revoked": Google won't refresh with this token again (delete it). "unavailable": try later. */
export class DriveTokenError extends Error {
  constructor(readonly code: "revoked" | "unavailable") {
    super(`drive token ${code}`);
  }
}

export interface AccessToken {
  accessToken: string;
  expiresIn: number;
}

/**
 * A fresh access token from the stored refresh token, limited to drive.file (the browser never
 * gets more than that). Throws DriveTokenError.
 */
export async function refreshAccessToken(refreshToken: string, clientSecret: string, fetchFn: typeof fetch = fetch): Promise<AccessToken> {
  let reply;
  try {
    reply = await postForm(
      GOOGLE_TOKEN_URL,
      { refresh_token: refreshToken, client_id: GOOGLE_CLIENT_ID, client_secret: clientSecret, grant_type: "refresh_token", scope: DRIVE_SCOPE },
      fetchFn,
    );
  } catch {
    throw new DriveTokenError("unavailable");
  }
  const { res, body } = reply;
  if (res.ok && typeof body?.access_token === "string") {
    const scopes = typeof body.scope === "string" ? body.scope.split(" ") : [DRIVE_SCOPE];
    // The grant no longer covers Drive: as good as revoked for us.
    if (!scopes.includes(DRIVE_SCOPE)) throw new DriveTokenError("revoked");
    const expiresIn = typeof body.expires_in === "number" && body.expires_in > 0 ? body.expires_in : 3599;
    return { accessToken: body.access_token, expiresIn };
  }
  // Revoked, expired (unused for 6 months, or 7 days while the app is in Testing), or the
  // password changed. Other errors (a bad client secret, admin policy) aren't the token's fault.
  if (body?.error === "invalid_grant") throw new DriveTokenError("revoked");
  throw new DriveTokenError("unavailable");
}

/** Revoke the person's grant to this app with Google. Best effort: never throws. */
export async function revokeToken(token: string, fetchFn: typeof fetch = fetch): Promise<void> {
  try {
    await postForm(GOOGLE_REVOKE_URL, { token }, fetchFn);
  } catch {
    // Nothing to do: the token is deleted on our side either way.
  }
}
