// Worker secrets. They aren't in wrangler.jsonc, so `wrangler types` only lists them when a
// .dev.vars file has them. Declared here, the same way, so the types don't depend on that file.
// Set with `npx wrangler secret put GOOGLE_CLIENT_SECRET`, or in .dev.vars locally.
interface Env {
  /** The OAuth web client's secret, for exchanging sign-in codes. Unset on previews: check it. */
  GOOGLE_CLIENT_SECRET: string;
}
declare namespace Cloudflare {
  interface Env {
    GOOGLE_CLIENT_SECRET: string;
  }
}
