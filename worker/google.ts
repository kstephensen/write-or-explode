/** Verifies the ID token from the "Sign in with Google" button. */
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
