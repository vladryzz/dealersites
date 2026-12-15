const LOCAL_HOSTS = new Set(["localhost", "127.0.0.1", "[::1]"]);
// "test" as a whole word: dealersites_test, test-db, test; not "contest".
const TEST_MARK = /(^|[_-])test($|[_-])/i;

/**
 * Throws unless the URL is clearly a local test database: a local host and
 * either a database name or an `application_name` parameter marked "test".
 */
export function assertTestDatabaseUrl(url: string | undefined): void {
  const refuse = (why: string) => {
    throw new Error(`resetDb refused to run: ${why}`);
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

// Local Prisma dev server "dealersites-test" (pnpm db:start). Override with TEST_DATABASE_URL.
export const TEST_DATABASE_URL =
  process.env.TEST_DATABASE_URL ??
  "postgres://postgres:postgres@localhost:51217/template1?sslmode=disable&application_name=dealersites_test";
