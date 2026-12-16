import { defineConfig } from "@playwright/test";
import { resolveTestDatabaseUrl } from "./tests/helpers/guard.ts";

const PORT = 3100;

// The app server and the spec files (which seed) both use the test database, never the one in .env.
const DATABASE_URL = resolveTestDatabaseUrl();
process.env.DATABASE_URL = DATABASE_URL;

export default defineConfig({
  testDir: "e2e",
  // Verifies the live server is the marked test database, then migrates it.
  globalSetup: "./tests/helpers/global-setup.ts",
  // Specs share one database.
  workers: 1,
  fullyParallel: false,
  reporter: "list",
  use: {
    baseURL: `http://aamotorpdx.localhost:${PORT}`,
    channel: "chrome", // the installed Google Chrome, in its own temporary profile
  },
  webServer: {
    command: `pnpm exec next build && pnpm exec next start -p ${PORT}`,
    env: {
      DATABASE_URL,
      E2E_BUILD: "1",
      ALLOW_PLACEHOLDER_CONFIG: "1",
      // Emails go to files in .emails-e2e, and neither Claude nor the email provider is ever called,
      // whatever keys .env holds.
      EMAIL_TRANSPORT: "file",
      PLACEHOLDER_EMAIL: "dealer@example.com",
      PLATFORM_SENDING_DOMAIN: "platform.example.com",
      AI_REPLIES: "off",
      ANTHROPIC_API_KEY: "",
      RESEND_API_KEY: "",
    },
    port: PORT,
    reuseExistingServer: false,
    timeout: 180_000,
  },
});
