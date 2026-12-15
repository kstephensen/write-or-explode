/** Small HTTP helpers for the API: JSON responses, errors, the CSRF guard and body reading. */
import type { ApiErrorCode } from "../shared/api";
import { PRODUCTION_ORIGINS } from "../shared/google";

/** Every /api response: never cached, never sniffed, varies by the session cookie. */
const API_HEADERS: Record<string, string> = {
  "Cache-Control": "no-store",
  "X-Content-Type-Options": "nosniff",
  Vary: "Cookie",
};

function apiHeaders(extra?: HeadersInit): Headers {
  const h = new Headers(API_HEADERS);
  if (extra) new Headers(extra).forEach((value, key) => h.append(key, value));
  return h;
}

export function json(body: unknown, status = 200, extra?: HeadersInit): Response {
  const headers = apiHeaders(extra);
  headers.set("Content-Type", "application/json; charset=utf-8");
  return new Response(JSON.stringify(body), { status, headers });
}

/** An error response: `{ "error": "<code>" }`. */
export function error(status: number, code: ApiErrorCode, extra?: HeadersInit): Response {
  return json({ error: code }, status, extra);
}

export function noContent(extra?: HeadersInit): Response {
  return new Response(null, { status: 204, headers: apiHeaders(extra) });
}

/**
 * A 302 for full-page navigations (sign-in with Google). No-store, and no Referer, so the URL
 * with Google's code in it isn't passed on.
 */
export function redirect(location: string, cookies: string[] = []): Response {
  const headers = apiHeaders({ Location: location, "Referrer-Policy": "no-referrer" });
  for (const c of cookies) headers.append("Set-Cookie", c);
  return new Response(null, { status: 302, headers });
}

export function isLocalHost(hostname: string): boolean {
  return hostname === "localhost" || hostname === "127.0.0.1" || hostname === "[::1]";
}

/**
 * Whether a state-changing request from `origin` is allowed. The live site's origins and the
 * request's own origin always are. In local dev (the request is to localhost), any
 * http://localhost origin is too, because the Vite dev server on :5173 proxies to the Worker on :8787.
 */
export function allowedOrigin(origin: string, url: URL): boolean {
  if (PRODUCTION_ORIGINS.includes(origin) || origin === url.origin) return true;
  if (!isLocalHost(url.hostname)) return false;
  try {
    const o = new URL(origin);
    return o.protocol === "http:" && isLocalHost(o.hostname) && o.origin === origin;
  } catch {
    return false;
  }
}

const BODY_METHODS = new Set(["POST", "PUT", "PATCH"]);

/**
 * CSRF guard for every state-changing request. SameSite=Lax already keeps the cookie off
 * cross-site POSTs and DELETEs; this adds an Origin allowlist, Sec-Fetch-Site and a JSON
 * content type (which a cross-site form can't send, and a cross-site fetch can't send without
 * a CORS preflight that this API never answers). Returns an error response, or null if allowed.
 */
export function guardMutation(request: Request, url: URL): Response | null {
  const origin = request.headers.get("Origin");
  if (!origin || !allowedOrigin(origin, url)) return error(403, "bad_origin");
  const site = request.headers.get("Sec-Fetch-Site");
  if (site !== null && site !== "same-origin") return error(403, "bad_origin");
  if (BODY_METHODS.has(request.method)) {
    const type = (request.headers.get("Content-Type") ?? "").split(";")[0].trim().toLowerCase();
    if (type !== "application/json") return error(415, "unsupported_media_type");
  }
  return null;
}

/** Read a JSON body of at most `maxBytes`. Returns the parsed value, or an error response. */
export async function readJson(request: Request, maxBytes: number): Promise<{ value: unknown } | Response> {
  const declared = Number(request.headers.get("Content-Length") ?? "0");
  if (declared > maxBytes) return error(413, "too_large");
  const text = await request.text();
  if (new TextEncoder().encode(text).byteLength > maxBytes) return error(413, "too_large");
  try {
    return { value: JSON.parse(text) as unknown };
  } catch {
    return error(400, "bad_request");
  }
}
