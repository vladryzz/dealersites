import path from "node:path";
import { defineConfig } from "vitest/config";
import { resolveTestDatabaseUrl } from "./tests/helpers/guard.ts";

export default defineConfig({
  resolve: { alias: { "@": path.resolve(import.meta.dirname, "src") } },
  // Some tests call a page as the function it is.
  oxc: { jsx: { runtime: "automatic" } },
  test: {
    environment: "node",
    include: ["tests/**/*.test.ts"],
    // Tests always use the test database, never the DATABASE_URL from .env or the shell.
    env: { DATABASE_URL: resolveTestDatabaseUrl() },
    setupFiles: ["tests/helpers/one-connection.ts"],
    globalSetup: ["tests/helpers/global-setup.ts"],
    // Database tests share one database and truncate it, so files run one at a time.
    fileParallelism: false,
    // Some tests play through a month of alerts and take 5 s, the usual limit, on a quiet computer.
    // A test that is cut off goes on in the background and fails the next one too.
    testTimeout: 30_000,
  },
});
