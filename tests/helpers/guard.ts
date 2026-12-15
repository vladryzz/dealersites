import { hostPort, requirePrismaDevUrl, TEST_SERVER, verifyOrMarkTestDatabase } from "../../scripts/db-identity.mjs";

const LOCAL_HOSTS = new Set(["localhost", "127.0.0.1", "[::1]"]);
// "test" as a whole word: dealersites_test, test-db, test; not "contest".
const TEST_MARK = /(^|[_-])test($|[_-])/i;

/**
 * First, cheap refusal: throws unless the URL names a local host and carries a "test" label
 * (database name or `application_name`). A label proves nothing about the live server, so
 * callers must also run `verifyOrMarkTestDatabase` against it.
 */
export function assertTestDatabaseUrl(url: string | undefined): void {
  const refuse = (why: string) => {
    throw new Error(`Refused to use database: ${why}`);
  };
  if (!url) return refuse("DATABASE_URL is not set");
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return refuse("DATABASE_URL is not a valid URL");
  }
  if (!LOCAL_HOSTS.has(parsed.hostname)) return refuse(`host "${parsed.hostname}" is not local`);
  const dbName = decodeURIComponent(parsed.pathname.slice(1));
  const appName = parsed.searchParams.get("application_name") ?? "";
  if (!TEST_MARK.test(dbName) && !TEST_MARK.test(appName)) {
    return refuse("database is not marked as a test database");
  }
}

function withTestLabel(url: string): string {
  const u = new URL(url);
  if (!u.searchParams.has("application_name")) u.searchParams.set("application_name", "dealersites_test");
  return u.toString();
}

/**
 * URL the tests use: TEST_DATABASE_URL if set, else the running `dealersites-test` Prisma dev
 * server found by name (never by assumed port or start order).
 */
export function resolveTestDatabaseUrl(): string {
  return process.env.TEST_DATABASE_URL ?? withTestLabel(requirePrismaDevUrl(TEST_SERVER));
}

/** True when the URL is the Prisma dev server named dealersites-test (so it may be marked). */
export function isNamedTestServer(url: string): boolean {
  try {
    return hostPort(url) === hostPort(requirePrismaDevUrl(TEST_SERVER));
  } catch {
    return false;
  }
}

export { verifyOrMarkTestDatabase };
