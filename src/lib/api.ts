/**
 * The one way the app calls its own /api: same-origin, JSON in and out, and a timeout on
 * every call. It only sends and reads. Each caller decides what an answer means for it
 * (the account spot shows nothing, sync tries again later, Drive asks to connect).
 */

/** How long any /api call may take before it counts as unreachable. */
export const API_TIMEOUT_MS = 10_000;

export interface ApiResult {
  status: number;
  ok: boolean;
  /** The parsed JSON body, or undefined if the answer wasn't JSON. */
  body: unknown;
}

/** No answer: offline, a network error, or the timeout. */
export class ApiUnreachable extends Error {
  constructor() {
    super("unreachable");
    this.name = "ApiUnreachable";
  }
}

export interface RequestOptions {
  /** Sent as JSON. */
  body?: unknown;
  /** Default API_TIMEOUT_MS. */
  timeoutMs?: number;
}

export interface Api {
  /** Resolves with any HTTP answer, whatever its status. Rejects with ApiUnreachable when there's none. */
  request(method: "GET" | "POST" | "PUT" | "DELETE", path: string, opts?: RequestOptions): Promise<ApiResult>;
}

/** `fetchImpl` is for tests. Default: the page's fetch (looked up per call, so tests can stub it). */
export function createApi(fetchImpl: typeof fetch = (input, init) => fetch(input, init)): Api {
  return {
    async request(method, path, opts = {}) {
      const hasBody = opts.body !== undefined;
      const ctrl = new AbortController();
      const timer = setTimeout(() => ctrl.abort(), opts.timeoutMs ?? API_TIMEOUT_MS);
      try {
        const res = await fetchImpl(path, {
          method,
          credentials: "same-origin",
          headers: hasBody ? { Accept: "application/json", "Content-Type": "application/json" } : { Accept: "application/json" },
          body: hasBody ? JSON.stringify(opts.body) : undefined,
          signal: ctrl.signal,
        });
        let body: unknown;
        if ((res.headers.get("Content-Type") ?? "").includes("application/json")) body = await res.json().catch(() => undefined);
        return { status: res.status, ok: res.ok, body };
      } catch {
        throw new ApiUnreachable();
      } finally {
        clearTimeout(timer);
      }
    },
  };
}

/** The `error` code of an error answer, if it has one. */
export function errorCode(r: ApiResult): string | undefined {
  const code = (r.body as { error?: unknown } | null | undefined)?.error;
  return typeof code === "string" ? code : undefined;
}

/** The session has ended (or never existed): 401 signed_out. */
export function isSignedOut(r: ApiResult): boolean {
  return r.status === 401 && errorCode(r) === "signed_out";
}
