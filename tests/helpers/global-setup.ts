import { execFileSync } from "node:child_process";
import { assertTestDatabaseUrl, TEST_DATABASE_URL } from "./guard";

// Applies migrations to the test database before any test file runs.
export default function setup(): void {
  assertTestDatabaseUrl(TEST_DATABASE_URL);
  try {
    execFileSync("pnpm", ["prisma", "migrate", "deploy"], {
      env: { ...process.env, DATABASE_URL: TEST_DATABASE_URL },
      stdio: "pipe",
    });
  } catch (e) {
    const err = e as { stdout?: Buffer; stderr?: Buffer };
    throw new Error(
      `Could not migrate the test database. Is it running? Start it with "pnpm db:start".\n${err.stdout ?? ""}${err.stderr ?? ""}`,
    );
  }
}
