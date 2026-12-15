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
