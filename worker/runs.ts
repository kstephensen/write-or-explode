/**
 * Synced runs: GET /api/runs (this person's runs, incremental and paged) and POST /api/runs
 * (a batch upsert). The browser keeps the history; this is the copy that follows the account.
 */
import type { RunsPage, RunsPostResponse } from "../shared/api";
import { RUN_ID, RUN_LIMITS, validateRun, type RunWire } from "../shared/runs";
import { withUser } from "./auth";
import { error, json, readJson } from "./http";

interface RunRow {
  id: string;
  ended_at: number;
  local_date: string;
  goal_type: "minutes" | "words";
  goal_amount: number;
  words: number;
  won: number;
  created_at: number;
}

function toWire(r: RunRow): RunWire {
  return {
    id: r.id,
    date: new Date(r.ended_at).toISOString(),
    localDate: r.local_date,
    goalType: r.goal_type,
    goalAmount: r.goal_amount,
    words: r.words,
    won: r.won === 1,
  };
}

const CURSOR = new RegExp(`^(\\d{1,16})\\.(${RUN_ID.source.slice(1, -1)})$`);
const DAY_MS = 24 * 60 * 60 * 1000;
const COLUMNS = "id, ended_at, local_date, goal_type, goal_amount, words, won, created_at";

/**
 * GET /api/runs?since=<ms>[&cursor=<next>]: runs stored since `since` (server clock), oldest
 * first, RUN_LIMITS.page at a time. `next` continues the same pull; `serverTime` (minus an
 * overlap) is where the next pull starts. `epoch` changes if the account is deleted and made again.
 */
export const getRuns = withUser(async ({ url, db, now }, { user }) => {
  const sinceParam = url.searchParams.get("since");
  const since = sinceParam === null ? 0 : /^\d{1,16}$/.test(sinceParam) ? Number(sinceParam) : NaN;
  if (!Number.isSafeInteger(since) || since > now + DAY_MS) return error(400, "bad_request");

  const cursorParam = url.searchParams.get("cursor");
  let cursor: { at: number; id: string } | null = null;
  if (cursorParam !== null) {
    const m = CURSOR.exec(cursorParam);
    if (!m || !Number.isSafeInteger(Number(m[1]))) return error(400, "bad_request");
    cursor = { at: Number(m[1]), id: m[2] };
  }

  const limit = RUN_LIMITS.page;
  const stmt = cursor
    ? db
        .prepare(
          `SELECT ${COLUMNS} FROM runs
           WHERE user_id = ?1 AND created_at >= ?2 AND (created_at > ?3 OR (created_at = ?3 AND id > ?4))
           ORDER BY created_at, id LIMIT ?5`,
        )
        .bind(user.id, since, cursor.at, cursor.id, limit + 1)
    : db
        .prepare(`SELECT ${COLUMNS} FROM runs WHERE user_id = ?1 AND created_at >= ?2 ORDER BY created_at, id LIMIT ?3`)
        .bind(user.id, since, limit + 1);
  const rows = (await stmt.all<RunRow>()).results;
  const page = rows.slice(0, limit);
  const last = page.at(-1);
  const next = rows.length > limit && last ? `${last.created_at}.${last.id}` : null;
  const body: RunsPage = { runs: page.map(toWire), next, serverTime: now, epoch: user.created_at };
  return json(body);
});

/**
 * POST /api/runs { runs: RunWire[] }: store up to RUN_LIMITS.batch runs. Runs already stored are
 * left alone, so re-sending is harmless. Invalid runs come back in `rejected` and aren't stored;
 * every other id sent is on the server afterwards.
 */
export const postRuns = withUser(async ({ request, db, deps, now }, { user }) => {
  const body = await readJson(request, RUN_LIMITS.bodyBytes);
  if (body instanceof Response) return body;
  const runs = (body.value as { runs?: unknown } | null)?.runs;
  if (typeof body.value !== "object" || body.value === null || !Array.isArray(runs) || runs.length === 0) return error(400, "bad_request");
  if (runs.length > RUN_LIMITS.batch) return error(413, "too_large");

  // Every run needs an id we can report back. Otherwise the whole batch is refused.
  const ids = new Set<string>();
  const valid: RunWire[] = [];
  const rejected: string[] = [];
  for (const raw of runs) {
    const id = (raw as { id?: unknown } | null)?.id;
    if (typeof raw !== "object" || raw === null || typeof id !== "string" || !RUN_ID.test(id)) return error(400, "bad_request");
    if (ids.has(id)) continue;
    ids.add(id);
    const run = validateRun(raw, now);
    if (run) valid.push(run);
    else rejected.push(id);
  }

  if (valid.length > 0) {
    const quota = deps.runQuota ?? RUN_LIMITS.quota;
    const stored = (await db.prepare("SELECT count(*) AS n FROM runs WHERE user_id = ?").bind(user.id).first<{ n: number }>())?.n ?? 0;
    if (stored + valid.length > quota) return error(403, "quota_exceeded");
  }

  let inserted = 0;
  if (valid.length > 0) {
    const insert = db.prepare(
      `INSERT INTO runs (user_id, id, ended_at, local_date, goal_type, goal_amount, words, won, created_at)
       VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9)
       ON CONFLICT (user_id, id) DO NOTHING`,
    );
    // One batch: one transaction, and one query against the per-request limit.
    const results = await db.batch(
      valid.map((r) => insert.bind(user.id, r.id, Date.parse(r.date), r.localDate, r.goalType, r.goalAmount, r.words, r.won ? 1 : 0, now)),
    );
    inserted = results.reduce((sum, r) => sum + (r.meta.changes ?? 0), 0);
  }
  const reply: RunsPostResponse = { inserted, rejected };
  return json(reply);
});
