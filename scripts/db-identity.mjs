// Identifies the local Prisma dev servers by name and the test database by a marker
// stored in it. Used by package scripts and the test helpers. Plain ESM so both can import it.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import pg from "pg";

export const DEV_SERVER = "dealersites-dev";
export const TEST_SERVER = "dealersites-test";
// Lives in its own schema so Prisma still sees an empty "public" schema (migrate deploy
// refuses a non-empty database that has no migration history).
export const MARKER_SCHEMA = "dealersites_guard";
export const MARKER_TABLE = `${MARKER_SCHEMA}.test_marker`;

/** Where `prisma dev` keeps one directory per named server (same rule as its env-paths use). */
function prismaDevDataDir() {
  const home = os.homedir();
  if (process.platform === "darwin") return path.join(home, "Library", "Application Support", "prisma-dev-nodejs");
  if (process.platform === "win32") {
    return path.join(process.env.LOCALAPPDATA ?? path.join(home, "AppData", "Local"), "prisma-dev-nodejs", "Data");
  }
  return path.join(process.env.XDG_DATA_HOME ?? path.join(home, ".local", "share"), "prisma-dev-nodejs");
}

/** host:port of a connection URL, or null when it is not a valid URL. */
export function hostPort(url) {
  try {
    const u = new URL(url);
    return `${u.hostname}:${u.port || "5432"}`;
  } catch {
    return null;
  }
}

/**
 * Connection URL of a running `prisma dev` server, looked up by its name in Prisma's own
 * server state (the same data `prisma dev ls` prints). Null if it is not running.
 */
export function prismaDevUrl(name) {
  let state;
  try {
    state = JSON.parse(fs.readFileSync(path.join(prismaDevDataDir(), name, "server.json"), "utf8"));
  } catch {
    return null;
  }
  const url = state?.exports?.database?.connectionString;
  if (typeof url !== "string" || !Number.isInteger(state.pid)) return null;
  try {
    process.kill(state.pid, 0); // throws if the process is gone
  } catch (e) {
    if (e?.code !== "EPERM") return null;
  }
  return url;
}

export function requirePrismaDevUrl(name) {
  const url = prismaDevUrl(name);
  if (!url) throw new Error(`Prisma dev server "${name}" is not running. Start it with "pnpm db:start".`);
  return url;
}

async function withClient(url, fn) {
  const client = new pg.Client({ connectionString: url });
  await client.connect();
  try {
    return await fn(client);
  } finally {
    await client.end();
  }
}

const markerExists = async (client) =>
  (await client.query("SELECT to_regclass($1) AS t", [MARKER_TABLE])).rows[0].t !== null;

/** True if the live server behind the URL carries the test-database marker. */
export const hasTestMarker = (url) => withClient(url, (c) => markerExists(c));

/** Live-server check used by the dev commands: the marker must NOT be present. */
export async function assertNotTestDatabase(url) {
  if (await hasTestMarker(url)) {
    throw new Error(`Refusing: ${hostPort(url)} is the test database (it carries the test marker).`);
  }
}

/** For `pnpm db:deploy`: a marked database is emptied by tests and checks, so no site may live in it. */
export async function assertNoTestMarker(url) {
  if (await hasTestMarker(url)) {
    throw new Error(
      `Refused: the database at ${hostPort(url)} is marked as a test database (schema ${MARKER_SCHEMA}), so tests or ` +
        "`pnpm check:database` may delete everything in it. Nothing was changed.\n" +
        "Point DATABASE_URL to a new, empty database for the site, and never use that one for tests or checks.",
    );
  }
}

/**
 * Strict check for scripts that write sample data: the URL must be the running Prisma dev
 * server named dealersites-dev, and that server must not carry the test marker.
 */
export async function assertDevServer(url) {
  const devUrl = requirePrismaDevUrl(DEV_SERVER);
  if (!url || hostPort(url) !== hostPort(devUrl)) {
    throw new Error(`Refusing: DATABASE_URL (${hostPort(url ?? "") ?? "not set"}) is not the local ${DEV_SERVER} server (${hostPort(devUrl)}).`);
  }
  await assertNotTestDatabase(url);
}

/**
 * Verifies the live server is the marked test database. When `markIfEmpty` is true and the
 * database has no tables at all, the marker is created first; a database that already holds
 * any table is never marked. Throws otherwise.
 */
export async function verifyOrMarkTestDatabase(url, { markIfEmpty = false } = {}) {
  await withClient(url, async (c) => {
    if (await markerExists(c)) return;
    const { rows } = await c.query("SELECT count(*)::int AS n FROM pg_tables WHERE schemaname = 'public'");
    if (!markIfEmpty || rows[0].n > 0) {
      throw new Error(
        `Refused: ${hostPort(url)} is not a marked test database` +
          (rows[0].n > 0 ? " and already contains tables, so it will not be marked" : ""),
      );
    }
    await c.query(`CREATE SCHEMA IF NOT EXISTS ${MARKER_SCHEMA}`);
    await c.query(`CREATE TABLE ${MARKER_TABLE} (id int PRIMARY KEY, created_at timestamptz NOT NULL DEFAULT now())`);
    await c.query(`INSERT INTO ${MARKER_TABLE} (id) VALUES (1)`);
  });
}

// ---- CLI: node scripts/db-identity.mjs <assert-dev | assert-deploy | env> ----
async function main(cmd) {
  try {
    process.loadEnvFile?.(".env");
  } catch {}
  const testUrl = prismaDevUrl(TEST_SERVER);
  if (cmd === "env") {
    const devUrl = requirePrismaDevUrl(DEV_SERVER);
    const current = process.env.DATABASE_URL;
    if (current && testUrl && hostPort(current) === hostPort(testUrl)) {
      throw new Error(`DATABASE_URL in .env points at the test server (${hostPort(current)}). Fix it.`);
    }
    if (current) {
      console.log(`.env DATABASE_URL already set (${hostPort(current)}); dev server is at ${hostPort(devUrl)}.`);
      return;
    }
    fs.appendFileSync(".env", `${fs.existsSync(".env") ? "\n" : ""}DATABASE_URL=${devUrl}\n`);
    console.log(`Wrote DATABASE_URL for ${DEV_SERVER} (${hostPort(devUrl)}) to .env`);
  } else if (cmd === "assert-dev") {
    const url = process.env.DATABASE_URL;
    if (!url) throw new Error('DATABASE_URL is not set. Run "pnpm db:start" to write it to .env.');
    if (testUrl && hostPort(url) === hostPort(testUrl)) throw new Error(`Refusing: DATABASE_URL points at the test server (${hostPort(url)}).`);
    await assertNotTestDatabase(url);
  } else if (cmd === "assert-deploy") {
    if (!process.env.DATABASE_URL) throw new Error("DATABASE_URL is not set.");
    await assertNoTestMarker(process.env.DATABASE_URL);
  } else {
    throw new Error(`unknown command: ${cmd}`);
  }
}

if (import.meta.url === `file://${process.argv[1]}`) {
  main(process.argv[2]).catch((e) => {
    console.error(e.message);
    process.exit(1);
  });
}
