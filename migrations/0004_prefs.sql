-- A signed-in person's settings, so they follow the account across devices. data is a JSON
-- PrefsWire (shared/prefs.ts): goal, grace, modes, export format and Drive folder. Never the
-- prompt or anything written. Each change on any device overwrites it: the latest save wins.
CREATE TABLE user_prefs (
  user_id    TEXT    PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  data       TEXT    NOT NULL,
  updated_at INTEGER NOT NULL              -- unix ms, server clock
) STRICT;

-- Words added to the spellchecker from the Fix typos review: single words, not drafts.
CREATE TABLE dictionary_words (
  user_id  TEXT    NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  word     TEXT    NOT NULL,
  added_at INTEGER NOT NULL,               -- unix ms, server clock
  PRIMARY KEY (user_id, word)
) STRICT;
