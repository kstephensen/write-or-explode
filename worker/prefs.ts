/**
 * Synced preferences: GET /api/prefs (the account's settings and dictionary words) and
 * PUT /api/prefs (save a change). The browser saves each change as it's made, so the row
 * always holds the latest settings: a PUT simply overwrites it.
 */
import type { PrefsResponse } from "../shared/api";
import { PREFS_LIMITS, validatePrefs, validateWord, type PrefsWire } from "../shared/prefs";
import { withUser } from "./auth";
import { error, json, readJson } from "./http";

async function readPrefs(db: D1Database, userId: string): Promise<PrefsResponse> {
  const [row, words] = await db.batch([
    db.prepare("SELECT data FROM user_prefs WHERE user_id = ?").bind(userId),
    db.prepare("SELECT word FROM dictionary_words WHERE user_id = ? ORDER BY word").bind(userId),
  ]);
  const data = (row.results[0] as { data: string } | undefined)?.data;
  let prefs: PrefsWire | null = null;
  if (data !== undefined) {
    try {
      prefs = validatePrefs(JSON.parse(data));
    } catch {
      prefs = null;
    }
  }
  return { prefs, words: (words.results as { word: string }[]).map((r) => r.word) };
}

/** A list of valid words, deduplicated, or null if it isn't one. */
function wordList(v: unknown): string[] | null {
  if (v === undefined) return [];
  if (!Array.isArray(v) || !v.every(validateWord)) return null;
  return [...new Set(v)];
}

/** GET /api/prefs: the saved settings (null if never saved) and dictionary words. */
export const getPrefs = withUser(async ({ db }, { user }) => json(await readPrefs(db, user.id)));

/**
 * PUT /api/prefs { prefs?, words?: { add, remove } }: save the settings (replacing what's there)
 * and apply the word changes, in one transaction. Answers with the account's state afterwards.
 */
export const putPrefs = withUser(async ({ request, db, now }, { user }) => {
  const body = await readJson(request, PREFS_LIMITS.bodyBytes);
  if (body instanceof Response) return body;
  const v = body.value;
  if (typeof v !== "object" || v === null || Array.isArray(v)) return error(400, "bad_request");
  const r = v as Record<string, unknown>;
  if (Object.keys(r).some((k) => k !== "prefs" && k !== "words")) return error(400, "bad_request");

  const prefs = r.prefs === undefined ? null : validatePrefs(r.prefs);
  if (r.prefs !== undefined && !prefs) return error(400, "bad_request");

  const w = r.words as Record<string, unknown> | undefined;
  if (w !== undefined && (typeof w !== "object" || w === null || Array.isArray(w) || Object.keys(w).some((k) => k !== "add" && k !== "remove")))
    return error(400, "bad_request");
  const add = wordList(w?.add);
  const remove = wordList(w?.remove);
  if (!add || !remove) return error(400, "bad_request");
  if (add.length + remove.length > PREFS_LIMITS.wordOps) return error(413, "too_large");

  if (add.length > 0) {
    const stored = (await db.prepare("SELECT count(*) AS n FROM dictionary_words WHERE user_id = ?").bind(user.id).first<{ n: number }>())?.n ?? 0;
    if (stored + add.length > PREFS_LIMITS.words) return error(403, "quota_exceeded");
  }

  const statements: D1PreparedStatement[] = [];
  if (prefs) {
    statements.push(
      db
        .prepare(
          `INSERT INTO user_prefs (user_id, data, updated_at) VALUES (?1, ?2, ?3)
           ON CONFLICT (user_id) DO UPDATE SET data = excluded.data, updated_at = excluded.updated_at`,
        )
        .bind(user.id, JSON.stringify(prefs), now),
    );
  }
  // Removes first, so a word both added and removed in one request ends up added.
  const del = db.prepare("DELETE FROM dictionary_words WHERE user_id = ?1 AND word = ?2");
  const ins = db.prepare("INSERT INTO dictionary_words (user_id, word, added_at) VALUES (?1, ?2, ?3) ON CONFLICT (user_id, word) DO NOTHING");
  statements.push(...remove.map((word) => del.bind(user.id, word)), ...add.map((word) => ins.bind(user.id, word, now)));
  if (statements.length > 0) await db.batch(statements);

  return json(await readPrefs(db, user.id));
});
