/**
 * Encryption at rest for Google Drive refresh tokens: AES-256-GCM with a key from the
 * DRIVE_TOKEN_KEY secret (32 random bytes, base64). The user id is bound in as additional data,
 * so a row copied to another user doesn't decrypt.
 */

const AAD_PREFIX = "woe-drive:v1:";

let cached: { secret: string; key: CryptoKey } | null = null;

/** The key from the secret, or null when it's missing or isn't 32 bytes of base64. */
export async function driveKey(secret: string | undefined): Promise<CryptoKey | null> {
  if (!secret) return null;
  if (cached?.secret === secret) return cached.key;
  let bytes: Uint8Array;
  try {
    bytes = Uint8Array.from(atob(secret.trim()), (c) => c.charCodeAt(0));
  } catch {
    return null;
  }
  if (bytes.length !== 32) return null;
  const key = await crypto.subtle.importKey("raw", bytes, "AES-GCM", false, ["encrypt", "decrypt"]);
  cached = { secret, key };
  return key;
}

export interface Sealed {
  iv: Uint8Array;
  ciphertext: Uint8Array;
}

const aad = (userId: string) => new TextEncoder().encode(AAD_PREFIX + userId);

export async function seal(key: CryptoKey, userId: string, plaintext: string): Promise<Sealed> {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const out = await crypto.subtle.encrypt({ name: "AES-GCM", iv, additionalData: aad(userId) }, key, new TextEncoder().encode(plaintext));
  return { iv, ciphertext: new Uint8Array(out) };
}

/** Throws if the key, the user id or the bytes don't match. */
export async function open(key: CryptoKey, userId: string, sealed: Sealed): Promise<string> {
  const out = await crypto.subtle.decrypt({ name: "AES-GCM", iv: sealed.iv, additionalData: aad(userId) }, key, sealed.ciphertext);
  return new TextDecoder().decode(out);
}
