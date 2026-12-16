/**
 * The Worker. Static files in dist/ are served by Cloudflare without running this; only /api/*
 * runs it first (assets.run_worker_first in wrangler.jsonc), plus any path with no matching file.
 */
import { deleteMe, me, signOut } from "./account";
import { API_PATHS } from "../shared/api";
import { AUTH_CALLBACK_PATH, AUTH_START_PATH } from "../shared/google";
import type { Deps, Handler } from "./context";
import { disconnectDrive, driveToken } from "./drive";
import { googleKeys } from "./google";
import { error, guardMutation } from "./http";
import { authCallback, startAuth } from "./oauth";
import { getPrefs, putPrefs } from "./prefs";
import { getRuns, postRuns } from "./runs";

interface Route {
  method: string;
  path: string;
  handler: Handler;
}

/** Add new endpoints here. Every non-GET route gets the CSRF guard; wrap with withUser() to require sign-in. */
export const routes: Route[] = [
  { method: "GET", path: AUTH_START_PATH, handler: startAuth },
  { method: "GET", path: AUTH_CALLBACK_PATH, handler: authCallback },
  { method: "DELETE", path: API_PATHS.session, handler: signOut },
  { method: "GET", path: API_PATHS.me, handler: me },
  { method: "DELETE", path: API_PATHS.me, handler: deleteMe },
  { method: "GET", path: API_PATHS.runs, handler: getRuns },
  { method: "POST", path: API_PATHS.runs, handler: postRuns },
  { method: "GET", path: API_PATHS.prefs, handler: getPrefs },
  { method: "PUT", path: API_PATHS.prefs, handler: putPrefs },
  { method: "POST", path: API_PATHS.driveToken, handler: driveToken },
  { method: "DELETE", path: API_PATHS.drive, handler: disconnectDrive },
];

export async function handle(request: Request, env: Env, deps: Deps): Promise<Response> {
  const url = new URL(request.url);
  if (url.pathname !== "/api" && !url.pathname.startsWith("/api/")) {
    // A path with no static file behind it: the same plain 404 as before there was a Worker.
    return new Response("Not found", { status: 404, headers: { "Content-Type": "text/plain; charset=utf-8" } });
  }

  const matches = routes.filter((r) => r.path === url.pathname);
  if (matches.length === 0) return error(404, "not_found");
  const route = matches.find((r) => r.method === request.method);
  if (!route) return error(405, "method_not_allowed", { Allow: matches.map((r) => r.method).join(", ") });

  // Branch previews have no database binding (see "previews" in wrangler.jsonc).
  const db = env.DB as D1Database | undefined;
  if (!db) return error(503, "unavailable");

  if (request.method !== "GET" && request.method !== "HEAD") {
    const blocked = guardMutation(request, url);
    if (blocked) return blocked;
  }

  try {
    return await route.handler({ request, url, env, db, deps, now: deps.now?.() ?? Date.now() });
  } catch (e) {
    // Never log request bodies, tokens or cookies.
    console.error(`${request.method} ${url.pathname} failed:`, e instanceof Error ? e.message : String(e));
    return error(500, "internal");
  }
}

export function createApp(deps: Deps): ExportedHandler<Env> {
  return { fetch: (request, env) => handle(request, env, deps) };
}

export default createApp({ getKey: googleKeys });
