import { applyD1Migrations, env } from "cloudflare:test";

// Each test file gets its own in-memory database with the real migrations applied.
await applyD1Migrations(env.DB, env.TEST_MIGRATIONS);
