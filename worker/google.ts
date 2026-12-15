/**
 * Sign-in with Google's authorization code: the browser gets a one-time code from Google's
 * popup, the Worker exchanges it for tokens, and verifies the ID token it gets back.
 */
import { createRemoteJWKSet, errors, jwtVerify, type JWTVerifyGetKey } from "jose";
import { GOOGLE_CLIENT_ID } from "../shared/google";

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

export const GOOGLE_TOKEN_URL = "https://oauth2.googleapis.com/token";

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

/**
 * Exchange the popup's one-time code for Google's tokens, and return the ID token. Only the
 * ID token is used: the access token is dropped, and no refresh token is asked for.
 *
 * In popup mode the code's redirect_uri is the page's origin (Google's code-model guide).
 * Clients set up for popups also accept "postmessage", so that's tried if Google says the
 * origin doesn't match.
 */
export async function exchangeCode(
  code: string,
  origin: string,
  clientSecret: string,
  fetchFn: typeof fetch = fetch,
): Promise<string> {
  for (const redirectUri of [origin, "postmessage"]) {
    let res: Response;
    try {
      res = await fetchFn(GOOGLE_TOKEN_URL, {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({
          code,
          client_id: GOOGLE_CLIENT_ID,
          client_secret: clientSecret,
          redirect_uri: redirectUri,
          grant_type: "authorization_code",
        }),
      });
    } catch {
      throw new SignInError("google_unavailable");
    }
    const body = (await res.json().catch(() => null)) as { id_token?: unknown; error?: unknown } | null;
    if (res.ok && typeof body?.id_token === "string") return body.id_token;
    if (body?.error === "redirect_uri_mismatch") continue;
    // invalid_grant: a used, expired or made-up code. Anything else 4xx: not a code we can use.
    if (res.status >= 400 && res.status < 500) throw new SignInError("invalid_token");
    throw new SignInError("google_unavailable");
  }
  throw new SignInError("invalid_token");
}
