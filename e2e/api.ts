import type { Page, Request } from "@playwright/test";
import type { RunWire } from "../shared/runs";

// Stand-ins for Google's library and the /api Worker, so e2e tests never call Google or a real Worker.

export const GIS = "https://accounts.google.com/gsi/client";

/** A stand-in for Google's library: the code client's "popup" answers at once with a code. */
const GIS_STUB = `
  window.google = { accounts: { oauth2: {
    initCodeClient(cfg) {
      window.__codeConfig = { client_id: cfg.client_id, scope: cfg.scope, ux_mode: cfg.ux_mode };
      return { requestCode() { setTimeout(() => cfg.callback({ code: "stub-code" }), 0); } };
    },
  } } };
`;

export const ADA = { name: "Ada Lovelace", email: "ada@example.com", picture: null, tag: "0123456789abcdef" };

export type Reply = { status: number; body?: unknown };

export interface Api {
  /** One answer for every GET /api/me, or a list used in order (the last one repeats). */
  me?: Reply | "abort" | (Reply | "abort")[];
  session?: Reply;
  gis?: "ok" | "abort";
  /** /api/runs: an in-memory account. Forced answers are used first, in order. */
  runs?: { stored?: RunWire[]; get?: Reply[]; post?: Reply[]; holdPost?: Promise<void> };
}

/** Stub Google and /api, and record what the page sends. */
export function stub(api: Api) {
  const sent: Request[] = [];
  let gisRequests = 0;
  const stored = [...(api.runs?.stored ?? [])];
  const meQueue = Array.isArray(api.me) ? [...api.me] : null;
  const json = (status: number, body?: unknown) => ({
    status,
    contentType: "application/json",
    body: body === undefined ? "" : JSON.stringify(body),
  });
  const setup = async (page: Page) => {
    await page.route(GIS, (route) => {
      gisRequests++;
      return api.gis === "abort" ? route.abort() : route.fulfill({ contentType: "text/javascript", body: GIS_STUB });
    });
    await page.route("**/api/**", async (route) => {
      const req = route.request();
      sent.push(req);
      const path = new URL(req.url()).pathname;
      if (path === "/api/me" && req.method() === "GET") {
        const me = meQueue ? (meQueue.length > 1 ? meQueue.shift()! : meQueue[0]) : (api.me as Reply | "abort" | undefined);
        if (me === "abort") return route.abort();
        const answer = me ?? { status: 401, body: { error: "signed_out" } };
        return route.fulfill(json(answer.status, answer.body));
      }
      if (path === "/api/session" && req.method() === "POST") {
        const s = api.session ?? { status: 200, body: { user: ADA } };
        return route.fulfill(json(s.status, s.body));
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
      return route.fulfill(json(404, { error: "not_found" }));
    });
  };
  /** The runs sent in each POST /api/runs so far. */
  const posted = () => sent.filter((r) => r.method() === "POST" && new URL(r.url()).pathname === "/api/runs").map((r) => (r.postDataJSON() as { runs: RunWire[] }).runs);
  return { setup, sent, stored, posted, gisRequests: () => gisRequests };
}
