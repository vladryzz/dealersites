import { execFileSync } from "node:child_process";
import { hostPort } from "../../scripts/db-identity.mjs";
import {
  assertTestDatabaseUrl,
  isNamedTestServer,
  resolveTestDatabaseUrl,
  verifyOrMarkTestDatabase,
} from "./guard";

/**
 * Verifies the live server is the marked test database, then applies migrations to it.
 * Nothing is changed on a server that fails verification. A database is only marked when it
 * is empty and `markIfEmpty` is set.
 */
export async function prepareTestDatabase(url: string, opts: { markIfEmpty: boolean }): Promise<void> {
  assertTestDatabaseUrl(url);
  await verifyOrMarkTestDatabase(url, opts);
  try {
    execFileSync("pnpm", ["prisma", "migrate", "deploy"], {
      env: { ...process.env, DATABASE_URL: url },
      stdio: "pipe",
    });
  } catch (e) {
    const err = e as { stdout?: Buffer; stderr?: Buffer };
    throw new Error(
      `Could not migrate the test database. Is it running? Start it with "pnpm db:start".\n${err.stdout ?? ""}${err.stderr ?? ""}`,
    );
  }
}

export default async function setup(): Promise<void> {
  const url = resolveTestDatabaseUrl();
  console.log(`[tests] test database: ${hostPort(url)}`);
  // Only the named Prisma dev test server may be marked; any other server must already be marked.
  await prepareTestDatabase(url, { markIfEmpty: isNamedTestServer(url) });
}
