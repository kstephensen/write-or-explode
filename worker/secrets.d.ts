// Worker secrets. They aren't in wrangler.jsonc, so `wrangler types` only lists them when a
// .dev.vars file has them. Declared here, the same way, so the types don't depend on that file.
// Set with `npx wrangler secret put <NAME>`, or in .dev.vars locally. Unset on previews: check them.
interface Env {
  /** The OAuth web client's secret, for exchanging sign-in codes and refreshing Drive tokens. */
  GOOGLE_CLIENT_SECRET: string;
  /** 32 random bytes, base64 (`openssl rand -base64 32`): encrypts stored Drive refresh tokens. */
  DRIVE_TOKEN_KEY: string;
}
declare namespace Cloudflare {
  interface Env {
    GOOGLE_CLIENT_SECRET: string;
    DRIVE_TOKEN_KEY: string;
  }
}
