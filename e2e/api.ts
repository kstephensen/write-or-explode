import type { Page, Request } from "@playwright/test";
import type { PrefsPut, PrefsWire } from "../shared/prefs";
import type { RunWire } from "../shared/runs";

// A stand-in for the /api Worker, so e2e tests never call Google or a real Worker. Sign-in is a
// full-page trip: GET /api/auth/google answers with a page that goes straight back, as if Google
// had said yes, and the stand-in is signed in from then on.

export const GIS = "https://accounts.google.com/gsi/client";

export const ADA = { name: "Ada Lovelace", email: "ada@example.com", picture: null, tag: "0123456789abcdef", drive: true };

export type Reply = { status: number; body?: unknown };

export interface Api {
  /** One answer for every GET /api/me, or a list used in order (the last one repeats). */
  me?: Reply | "abort" | (Reply | "abort")[];
  /**
   * What the trip to Google comes back with, as a query string ("auth=unverified",
   * "drive=denied"). Default: signed in as ADA (and Drive connected, for drive=1).
   */
  authReturn?: (start: URL) => string;
  /** POST /api/drive/token answers, used in order. Default: a fresh token each time. */
  driveToken?: Reply[];
  /** /api/runs: an in-memory account. Forced answers are used first, in order. */
  runs?: { stored?: RunWire[]; get?: Reply[]; post?: Reply[]; holdPost?: Promise<void> };
  /** /api/prefs: an in-memory account's settings and dictionary. */
  prefs?: { prefs?: PrefsWire | null; words?: string[] };
}

/** Stub Google and /api, and record what the page sends. */
export function stub(api: Api) {
  const sent: Request[] = [];
  let gisRequests = 0;
  let googleRequests = 0;
  let tokens = 0;
  /** Set by a successful trip to Google: /api/me answers with this from then on. */
  let signedInAs: typeof ADA | null = null;
  const stored = [...(api.runs?.stored ?? [])];
  const prefs = { prefs: api.prefs?.prefs ?? null, words: new Set(api.prefs?.words ?? []) };
  const meQueue = Array.isArray(api.me) ? [...api.me] : null;
  const json = (status: number, body?: unknown) => ({
    status,
    contentType: "application/json",
    body: body === undefined ? "" : JSON.stringify(body),
  });
  const setup = async (page: Page) => {
    // Sign-in loads nothing from Google in the page: count anything that tries.
    await page.route("https://accounts.google.com/**", (route) => {
      googleRequests++;
      if (route.request().url().startsWith(GIS)) gisRequests++;
      return route.abort();
    });
    await page.route("**/api/**", async (route) => {
      const req = route.request();
      sent.push(req);
      const path = new URL(req.url()).pathname;
      if (path === "/api/auth/google" && req.method() === "GET") {
        const start = new URL(req.url());
        const back = api.authReturn?.(start) ?? (start.searchParams.get("drive") === "1" ? "drive=connected" : "");
        if (!back.includes("auth=") && !back.includes("drive=denied")) signedInAs = { ...ADA, drive: true };
        const target = back ? `/?${back}` : "/";
        return route.fulfill({ status: 200, contentType: "text/html", body: `<script>location.replace(${JSON.stringify(target)})</script>` });
      }
      if (path === "/api/drive/token" && req.method() === "POST") {
        const forced = api.driveToken?.shift();
        if (forced) return route.fulfill(json(forced.status, forced.body));
        return route.fulfill(json(200, { access_token: `server-token-${++tokens}`, expires_in: 3599 }));
      }
      if (path === "/api/drive" && req.method() === "DELETE") return route.fulfill({ status: 204 });
      if (path === "/api/me" && req.method() === "GET") {
        if (signedInAs && !meQueue) return route.fulfill(json(200, { user: signedInAs }));
        const me = meQueue ? (meQueue.length > 1 ? meQueue.shift()! : meQueue[0]) : (api.me as Reply | "abort" | undefined);
        if (me === "abort") return route.abort();
        const answer = me ?? { status: 401, body: { error: "signed_out" } };
        return route.fulfill(json(answer.status, answer.body));
      }
      if (path === "/api/session" && req.method() === "DELETE") return route.fulfill({ status: 204 });
      if (path === "/api/me" && req.method() === "DELETE") return route.fulfill({ status: 204 });
      if (path === "/api/runs" && api.runs) {
        if (req.method() === "GET") {
          const forced = api.runs.get?.shift();
          if (forced) return route.fulfill(json(forced.status, forced.body));
          return route.fulfill(json(200, { runs: stored, next: null, serverTime: Date.now(), epoch: 1 }));
        }
        if (req.method() === "POST") {
          await api.runs.holdPost;
          const forced = api.runs.post?.shift();
          if (forced) return route.fulfill(json(forced.status, forced.body));
          let inserted = 0;
          for (const run of (req.postDataJSON() as { runs: RunWire[] }).runs) {
            if (stored.some((r) => r.id === run.id)) continue;
            stored.push(run);
            inserted++;
          }
          return route.fulfill(json(200, { inserted, rejected: [] }));
        }
      }
      if (path === "/api/prefs" && api.prefs) {
        if (req.method() === "PUT") {
          const body = req.postDataJSON() as PrefsPut;
          if (body.prefs) prefs.prefs = body.prefs;
          body.words?.remove.forEach((w) => prefs.words.delete(w));
          body.words?.add.forEach((w) => prefs.words.add(w));
        }
        return route.fulfill(json(200, { prefs: prefs.prefs, words: [...prefs.words].sort() }));
      }
      return route.fulfill(json(404, { error: "not_found" }));
    });
  };
  /** The runs sent in each POST /api/runs so far. */
  const posted = () => sent.filter((r) => r.method() === "POST" && new URL(r.url()).pathname === "/api/runs").map((r) => (r.postDataJSON() as { runs: RunWire[] }).runs);
  /** Trips to Google's sign-in, in order. */
  const authStarts = () => sent.filter((r) => new URL(r.url()).pathname === "/api/auth/google").map((r) => new URL(r.url()));
  /** The bodies of each PUT /api/prefs so far. */
  const prefsPuts = () => sent.filter((r) => r.method() === "PUT" && new URL(r.url()).pathname === "/api/prefs").map((r) => r.postDataJSON() as PrefsPut);
  return { setup, sent, stored, prefs, prefsPuts, posted, authStarts, gisRequests: () => gisRequests, googleRequests: () => googleRequests };
}
