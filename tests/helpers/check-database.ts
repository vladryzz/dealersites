import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { parseEnv } from "node:util";
import pg from "pg";
import type { TestProject } from "vitest/node";
import { hostPort, MARKER_SCHEMA, MARKER_TABLE } from "../../scripts/db-identity.mjs";

// Guards the database of `pnpm check:database`, which may be on another host: it must be empty, or carry the
// marker of a test database. An empty one is empty again afterwards. And it must not be the site's own.

declare module "vitest" {
  interface ProvidedContext {
    /** Whether the database works on several transactions at a time. */
    runsTogether: boolean;
  }
}

/** Says that this check marked the database, so it may drop the tables in it, also after a run that died. */
const MADE_HERE = "made by pnpm check:database";

async function withClient<T>(url: string, run: (client: pg.Client) => Promise<T>): Promise<T> {
  const client = new pg.Client({ connectionString: url });
  client.on("error", () => {}); // the local Prisma server drops connections when they close
  await client.connect();
  try {
    return await run(client);
  } finally {
    await client.end().catch(() => {});
  }
}

const madeHere = async (client: pg.Client) =>
  (await client.query("SELECT obj_description(to_regnamespace($1), 'pg_namespace') AS note", [MARKER_SCHEMA])).rows[0].note === MADE_HERE;

const isMarked = async (client: pg.Client) =>
  (await client.query("SELECT to_regclass($1) IS NOT NULL AS marked", [MARKER_TABLE])).rows[0].marked as boolean;

/** Tables, views, types and functions of any schema, except what Postgres or an extension brought. */
const THINGS = `
  SELECT count(*)::int AS things FROM (
    SELECT oid, relnamespace AS schema FROM pg_class
    UNION ALL SELECT oid, pronamespace FROM pg_proc
    UNION ALL SELECT oid, typnamespace FROM pg_type
  ) AS thing
  JOIN pg_namespace ON pg_namespace.oid = thing.schema
  WHERE nspname NOT LIKE 'pg\\_%' AND nspname NOT IN ('information_schema', '_prisma_dev_wal') -- the latter is the local Prisma server's own
    AND NOT EXISTS (SELECT 1 FROM pg_depend WHERE objid = thing.oid AND deptype = 'e')`;

/** The first table that holds a row, apart from the marker and Prisma's list of migrations. */
async function tableWithRows(client: pg.Client): Promise<string | undefined> {
  const { rows } = await client.query<{ name: string }>(`
    SELECT format('%I.%I', schemaname, tablename) AS name FROM pg_tables
    WHERE schemaname NOT LIKE 'pg\\_%' AND schemaname NOT IN ('information_schema', '_prisma_dev_wal', '${MARKER_SCHEMA}')
      AND tablename <> '_prisma_migrations'`);
  for (const { name } of rows) if ((await client.query(`SELECT 1 FROM ${name} LIMIT 1`)).rows.length > 0) return name;
}

/** What tells one database of one server from all others, whatever address leads there. */
const identityOf = (url: string) =>
  withClient(url, async (client) => {
    const { rows } = await client.query<{ identity: string }>(
      "SELECT concat_ws(' ', pg_postmaster_start_time(), oid, datname) AS identity FROM pg_database WHERE datname = current_database()",
    );
    return rows[0].identity;
  });

const LOCAL = /^(localhost|127\.0\.0\.1|\[::1\])$/;
const addressOf = (url: string) => {
  const { hostname, port, pathname } = new URL(url);
  return `${hostname.replace(LOCAL, "localhost")}:${port || "5432"}${pathname}`;
};

/** Throws if the database is one that a site uses: by its address, and by asking both. */
export async function refuseSiteDatabase(url: string, siteUrls: string[]): Promise<void> {
  for (const siteUrl of siteUrls) {
    const isSame =
      addressOf(url) === addressOf(siteUrl) ||
      // One that can't be reached can't be asked.
      (await identityOf(url)) === (await identityOf(siteUrl).catch(() => null));
    if (isSame) throw new Error("Refused: CHECK_DATABASE_URL leads to the same database as DATABASE_URL. Nothing was changed. Use a separate, new, empty database.");
  }
}

/** Every DATABASE_URL that a command here would use: from the shell and from the .env files. */
function siteUrls(): string[] {
  const files = [".env", ".env.local", ".env.development", ".env.development.local", ".env.production", ".env.production.local"];
  const found = files.filter((file) => existsSync(file)).map((file) => parseEnv(readFileSync(file, "utf8")).DATABASE_URL);
  return [...new Set([process.env.DATABASE_URL, ...found])].filter((url): url is string => Boolean(url));
}

/**
 * Throws, and changes nothing, unless the database is empty or marked. Marks an empty one. One that this
 * check marked itself, in a run that died, is taken again only without rows: somebody may use it by now.
 */
export async function takeDatabase(url: string): Promise<void> {
  if (new URL(url).searchParams.has("schema")) throw new Error("Refused: leave ?schema= out, the check uses the public schema.");
  await withClient(url, async (client) => {
    if (await isMarked(client)) {
      const table = (await madeHere(client)) && (await tableWithRows(client));
      if (!table) return;
      throw new Error(
        `Refused: an earlier run of this check was cut off in the database at ${hostPort(url)}, and ${table} has rows. They may be ` +
          "somebody's, so nothing was changed. Use a new, empty database.",
      );
    }
    const { things } = (await client.query(THINGS)).rows[0];
    if (things > 0) throw new Error(`Refused: the database at ${hostPort(url)} is neither empty nor marked as a test database. Nothing was changed.`);
    await client.query(`
      CREATE SCHEMA ${MARKER_SCHEMA};
      COMMENT ON SCHEMA ${MARKER_SCHEMA} IS '${MADE_HERE}';
      CREATE TABLE ${MARKER_TABLE} (id int PRIMARY KEY)`);
  });
}

/** Empties the app's tables in a marked database. */
export async function emptyTables(url: string): Promise<void> {
  await withClient(url, async (client) => {
    if (!(await isMarked(client))) throw new Error(`Refused: the database at ${hostPort(url)} is not marked as a test database.`);
    const tables = await namesOf(client, "SELECT tablename AS name FROM pg_tables WHERE schemaname = 'public' AND tablename <> '_prisma_migrations'");
    if (tables) await client.query(`TRUNCATE TABLE ${tables} CASCADE`);
  });
}

/** Leaves no rows, and in a database that was empty nothing at all. */
export async function leaveDatabase(url: string): Promise<void> {
  await emptyTables(url);
  await withClient(url, async (client) => {
    if (!(await madeHere(client))) return;
    const tables = await namesOf(client, "SELECT tablename AS name FROM pg_tables WHERE schemaname = 'public'");
    if (tables) await client.query(`DROP TABLE ${tables} CASCADE`);
    const enums = await namesOf(client, "SELECT typname AS name FROM pg_type WHERE typnamespace = 'public'::regnamespace AND typtype = 'e'");
    if (enums) await client.query(`DROP TYPE ${enums}`);
    await client.query(`DROP SCHEMA ${MARKER_SCHEMA} CASCADE`);
  });
}

const namesOf = async (client: pg.Client, query: string) =>
  (await client.query<{ name: string }>(query)).rows.map(({ name }) => `"public"."${name}"`).join(", ");

/** Holds a lock in one transaction and asks for it in another. A server that takes one at a time doesn't answer until the first ends. */
const runsTogether = (url: string): Promise<boolean> =>
  withClient(url, (first) =>
    withClient(url, async (second) => {
      await first.query("BEGIN");
      await first.query("SELECT pg_advisory_xact_lock(hashtext('check:database'))");
      const isFree = second.query("SELECT pg_try_advisory_xact_lock(hashtext('check:database')) AS free").then(({ rows }) => rows[0].free as boolean);
      const answer = await Promise.race([isFree, new Promise<null>((resolve) => setTimeout(() => resolve(null), 5_000))]);
      await first.query("ROLLBACK");
      await isFree;
      return answer === false;
    }),
  );

export default async function setup(project: TestProject): Promise<() => Promise<void>> {
  const url = process.env.CHECK_DATABASE_URL!;
  await refuseSiteDatabase(url, siteUrls());
  await takeDatabase(url);
  try {
    execFileSync("pnpm", ["prisma", "migrate", "deploy"], { env: { ...process.env, DATABASE_URL: url }, stdio: "pipe" });
    await emptyTables(url);
  } catch (error) {
    await leaveDatabase(url);
    throw new Error(`The database could not be prepared.\n${(error as { stderr?: Buffer }).stderr ?? (error as Error).message}`);
  }
  const isReal = await runsTogether(url);
  project.provide("runsTogether", isReal);
  console.log(`[check] database: ${hostPort(url)}`);
  return async () => {
    await leaveDatabase(url);
    console.log(
      isReal
        ? "[check] This server runs transactions together, so the results above count."
        : "[check] NOT PROVEN: this server runs one transaction at a time, as the local Prisma server does.\n" +
            "[check] The run only shows that the checks work. Run them against a real Postgres.",
    );
  };
}
