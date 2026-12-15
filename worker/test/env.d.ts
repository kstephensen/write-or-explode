declare namespace Cloudflare {
  interface Env {
    /** Test only: the migrations in migrations/, applied by apply-migrations.ts. */
    TEST_MIGRATIONS: import("cloudflare:test").D1Migration[];
  }
}
