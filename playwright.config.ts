import { defineConfig } from "@playwright/test";
import { resolveTestDatabaseUrl } from "./tests/helpers/guard.ts";

const PORT = 3100;
/** The same build once more, with a sample video at the top of the home page. The specs answer for its address. */
const VIDEO_PORT = 3101;

// Only for the e2e run. The specs need them too, to read what was saved and to make old forms.
const PII_ENCRYPTION_KEY = Buffer.alloc(32, "e2e-only").toString("base64");
process.env.PII_ENCRYPTION_KEY = PII_ENCRYPTION_KEY;

const SESSION_SECRET = "for the e2e run only, protects nothing";
process.env.SESSION_SECRET = SESSION_SECRET;

const OWNER_ALERT_EMAIL = "owner@example.com";
process.env.OWNER_ALERT_EMAIL = OWNER_ALERT_EMAIL;

const RESEND_WEBHOOK_SECRET = `whsec_${Buffer.alloc(24, "test-only").toString("base64")}`;

// The app server and the spec files (which seed) both use the test database, never the one in .env.
const DATABASE_URL = resolveTestDatabaseUrl();
process.env.DATABASE_URL = DATABASE_URL;

const APP_ENV = {
  DATABASE_URL,
  E2E_BUILD: "1",
  ALLOW_PLACEHOLDER_CONFIG: "1",
  // Emails go to files in .emails-e2e, and neither Claude nor the email provider is ever called,
  // whatever keys .env holds.
  EMAIL_TRANSPORT: "file",
  PLACEHOLDER_EMAIL: "dealer@example.com",
  PLATFORM_SENDING_DOMAIN: "platform.example.com",
  // Whom a dealer is to contact when a payment is late. Long, as an address can be.
  PLATFORM_CONTACT: "accounts-and-billing@dealer-websites.platform.example.com",
  AI_REPLIES: "off",
  // ID scans go to .id-scans-e2e, encrypted with a key that protects nothing.
  PII_ENCRYPTION_KEY,
  ID_SCAN_STORAGE: "file",
  CRON_SECRET: "e2e-cron-secret",
  SESSION_SECRET,
  // Nobody calls the webhook but the specs, and the owner's emails go to files as well.
  RESEND_WEBHOOK_SECRET,
  OWNER_ALERT_EMAIL,
  ANTHROPIC_API_KEY: "",
  RESEND_API_KEY: "",
};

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
  webServer: [
    {
      // What the running app writes goes to a file, which the portal's specs search for personal details.
      command: `pnpm exec next build && pnpm exec next start -p ${PORT} > .next-e2e/server.log 2>&1`,
      env: { ...APP_ENV, SAMPLE_HERO_VIDEO: "" },
      port: PORT,
      reuseExistingServer: false,
      timeout: 180_000,
    },
    {
      // Playwright starts it once the first one answers, so the build is there.
      command: `pnpm exec next start -p ${VIDEO_PORT}`,
      env: { ...APP_ENV, SAMPLE_HERO_VIDEO: "https://video.example.com/sample.webm https://video.example.com/sample.mp4", SAMPLE_HERO_STILL: "https://video.example.com/still.svg" },
      port: VIDEO_PORT,
      reuseExistingServer: false,
    },
  ],
});
