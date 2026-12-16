/**
 * The /api contract, used by the app and the Worker: the paths, what each one answers with,
 * and every error code. The sign-in paths are in google.ts; the run format is in runs.ts.
 */
import type { PrefsWire } from "./prefs";
import type { RunWire } from "./runs";

export const API_PATHS = {
  /** GET: who's signed in. DELETE: delete the account. */
  me: "/api/me",
  /** DELETE: sign out this device. */
  session: "/api/session",
  /** GET: a page of the account's runs. POST: store some. */
  runs: "/api/runs",
  /** GET: the account's settings and dictionary words. PUT: save a change. */
  prefs: "/api/prefs",
  /** POST: a Drive access token for the signed-in person. */
  driveToken: "/api/drive/token",
  /** DELETE: disconnect Google Drive. */
  drive: "/api/drive",
} as const;

/** The person, as the browser sees them. */
export interface PublicUser {
  name: string | null;
  email: string;
  picture: string | null;
  /** Stable, opaque account tag. The browser keys its synced stats by it. */
  tag: string;
}

/** GET /api/me, 200. */
export interface MeResponse {
  user: PublicUser & {
    /** A Drive token is stored, so Save to Drive needs no Google window. */
    drive: boolean;
  };
}

/** POST /api/drive/token, 200. */
export interface DriveTokenResponse {
  access_token: string;
  /** seconds */
  expires_in: number;
}

/** GET /api/runs, 200. */
export interface RunsPage {
  runs: RunWire[];
  /** Cursor for the next page, or null on the last one. */
  next: string | null;
  /** The server's clock (unix ms), for the next pull's `since`. */
  serverTime: number;
  /** When the account was made (unix ms). It changes if the account is deleted and made again. */
  epoch: number;
}

/** POST /api/runs, 200. */
export interface RunsPostResponse {
  inserted: number;
  /** Ids of runs that failed validation and weren't stored. */
  rejected: string[];
}

/** GET or PUT /api/prefs, 200. */
export interface PrefsResponse {
  /** null until the account first saves its settings. */
  prefs: PrefsWire | null;
  /** The personal dictionary, sorted. */
  words: string[];
}

/** Every `error` code the Worker answers with. */
export type ApiErrorCode =
  | "bad_origin"
  | "bad_request"
  | "drive_not_connected"
  | "google_unavailable"
  | "insecure"
  | "internal"
  | "method_not_allowed"
  | "not_configured"
  | "not_found"
  | "quota_exceeded"
  | "signed_out"
  | "too_large"
  | "unavailable"
  | "unsupported_media_type";

/** Any error answer: `{ "error": "<code>" }`. */
export interface ApiError {
  error: ApiErrorCode;
}
