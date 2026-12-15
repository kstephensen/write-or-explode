-- Google Drive access for signed-in people: Google's refresh token, so Save to Drive never opens
-- a Google window. Encrypted with AES-256-GCM (worker/crypto.ts): the key is the DRIVE_TOKEN_KEY
-- Worker secret, and the user id is bound in, so a row moved to another user won't decrypt.
-- One row per person. Kept across sign-outs (other devices still use it); deleted, and revoked
-- with Google, on "Disconnect Google Drive" and on account deletion.
CREATE TABLE drive_credentials (
  user_id     TEXT    PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  key_version INTEGER NOT NULL DEFAULT 1,
  iv          BLOB    NOT NULL CHECK (length(iv) = 12),
  ciphertext  BLOB    NOT NULL,
  scope       TEXT    NOT NULL,            -- the scopes Google reported, space-separated
  created_at  INTEGER NOT NULL,            -- unix ms
  updated_at  INTEGER NOT NULL             -- unix ms
) STRICT;
