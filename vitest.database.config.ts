import path from "node:path";
import { defineConfig } from "vitest/config";

// `pnpm check:database`: what the app relies on when several servers work on one real Postgres at once.
// It is not part of `pnpm test`, whose local server runs transactions one at a time.
const url = process.env.CHECK_DATABASE_URL;
if (!url) throw new Error("Set CHECK_DATABASE_URL to an empty Postgres database, or to one marked as a test database.");

export default defineConfig({
  resolve: { alias: { "@": path.resolve(import.meta.dirname, "src") } },
  test: {
    environment: "node",
    include: ["tests/database.check.ts"],
    // Nothing here may reach Claude or the email provider, whatever the shell has set.
    env: { DATABASE_URL: url, ANTHROPIC_API_KEY: "", RESEND_API_KEY: "", EMAIL_TRANSPORT: "", PLATFORM_SENDING_DOMAIN: "platform.example.com", OWNER_ALERT_EMAIL: "sam@owner.example.com" },
    globalSetup: ["tests/helpers/check-database.ts"],
    testTimeout: 120_000,
    hookTimeout: 120_000,
  },
});
