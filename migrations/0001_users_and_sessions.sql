-- People who signed in with Google. id is Google's stable "sub" claim; email can change, so it isn't the key.
CREATE TABLE users (
  id            TEXT PRIMARY KEY,          -- Google sub
  email         TEXT NOT NULL,
  name          TEXT,                      -- display name from Google, at most 200 characters
  picture       TEXT,                      -- https avatar URL from Google, or NULL
  created_at    INTEGER NOT NULL,          -- unix ms
  updated_at    INTEGER NOT NULL,          -- unix ms: profile last refreshed (every sign-in)
  last_login_at INTEGER NOT NULL           -- unix ms
) STRICT;

-- Sign-in sessions. Named "auth_" so they aren't confused with writing sessions (src/stats.ts).
-- id is the SHA-256 (hex) of the cookie's token. The token itself is never stored.
CREATE TABLE auth_sessions (
  id         TEXT PRIMARY KEY,
  user_id    TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at INTEGER NOT NULL,             -- unix ms
  expires_at INTEGER NOT NULL,             -- unix ms
  renewed_at INTEGER NOT NULL              -- unix ms: last time expires_at was pushed out
) STRICT;

CREATE INDEX auth_sessions_user_id ON auth_sessions(user_id);
CREATE INDEX auth_sessions_expires_at ON auth_sessions(expires_at);
