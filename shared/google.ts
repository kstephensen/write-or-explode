/**
 * Google sign-in settings shared by the browser (src/) and the Worker (worker/).
 * The OAuth web client ID is public: it's sent to every browser that shows the button.
 */
export const GOOGLE_CLIENT_ID = "82995712065-vfslb7vdut9n4lr4l8sn89lanpbnbaci.apps.googleusercontent.com";

/** Origins registered with Google for this client. Sign-in only works on these. */
export const SIGN_IN_ORIGINS: readonly string[] = [
  "https://writeorexplode.com",
  "https://www.writeorexplode.com",
  "http://localhost",
  "http://localhost:5173",
  "http://localhost:8787",
];

/** The live site's origins: the Worker accepts state-changing requests from these. */
export const PRODUCTION_ORIGINS: readonly string[] = ["https://writeorexplode.com", "https://www.writeorexplode.com"];

/** Drive access: only the files this app makes and the folders you pick for it. */
export const DRIVE_SCOPE = "https://www.googleapis.com/auth/drive.file";

/** Sign-in asks for who you are and for Drive, on one Google screen. */
export const SIGN_IN_SCOPES = `openid email profile ${DRIVE_SCOPE}`;

/** Full-page sign-in: the app navigates here, the Worker sends you to Google and back. */
export const AUTH_START_PATH = "/api/auth/google";
export const AUTH_CALLBACK_PATH = "/api/auth/google/callback";

/** `?auth=` on the way back from Google when sign-in didn't work. */
export type AuthResult = "denied" | "failed" | "unverified" | "unavailable";
export const AUTH_RESULTS: readonly AuthResult[] = ["denied", "failed", "unverified", "unavailable"];

/** `?drive=` on the way back from connecting Drive (Save to Drive, signed in, Drive not yet allowed). */
export type DriveResult = "connected" | "denied" | "failed";
export const DRIVE_RESULTS: readonly DriveResult[] = ["connected", "denied", "failed"];
