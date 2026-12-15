import type { JWTVerifyGetKey } from "jose";

/** Things tests swap out: Google's keys, calls to Google's token endpoint, the clock and the runs quota. */
export interface Deps {
  getKey: JWTVerifyGetKey;
  googleFetch?: typeof fetch;
  now?: () => number;
  /** Runs stored per account (tests lower it). Default RUN_LIMITS.quota. */
  runQuota?: number;
}

/** What every route handler gets. */
export interface Ctx {
  request: Request;
  url: URL;
  env: Env;
  db: D1Database;
  deps: Deps;
  /** unix ms, fixed for the whole request */
  now: number;
}

export type Handler = (ctx: Ctx) => Promise<Response>;
