import { execFile } from "node:child_process";
import { afterAll, beforeAll, beforeEach, describe, expect, test } from "vitest";
import { startPrismaDevServer, type Server } from "@prisma/dev";
import pg from "pg";
import { assertDevServer, MARKER_SCHEMA, MARKER_TABLE, prismaDevUrl, DEV_SERVER, TEST_SERVER } from "../scripts/db-identity.mjs";
import packageJson from "../package.json";
import { leaveDatabase, refuseSiteDatabase, takeDatabase } from "./helpers/check-database";
import { resetDb } from "./helpers/db";
import { prepareTestDatabase } from "./helpers/global-setup";
import { resolveTestDatabaseUrl } from "./helpers/guard";
import { startProxy } from "./helpers/silent-proxy";

// A disposable third server: never the dev server, never the real test server.
let server: Server;
let url: string; // carries the "test" label but is NOT a marked test database

async function sql<T extends pg.QueryResultRow = pg.QueryResultRow>(text: string): Promise<T[]> {
  const c = new pg.Client({ connectionString: url });
  await c.connect();
  try {
    return (await c.query<T>(text)).rows;
  } finally {
    await c.end();
  }
}

beforeAll(async () => {
  server = await startPrismaDevServer({ name: "dealersites-guard-test", persistenceMode: "stateless" });
  const u = new URL(server.database.connectionString);
  u.searchParams.set("application_name", "dealersites_test");
  url = u.toString();
  await sql("CREATE TABLE precious (id int PRIMARY KEY)");
  await sql("INSERT INTO precious VALUES (1), (2)");
}, 60_000);

afterAll(async () => {
  await server?.close();
});

const surviving = async () => (await sql<{ n: number }>("SELECT count(*)::int AS n FROM precious"))[0].n;

describe("live server identity", () => {
  test("the third server is neither the dev nor the test server", () => {
    const host = new URL(url).port;
    expect(host).not.toBe(new URL(prismaDevUrl(DEV_SERVER) ?? "postgres://x:1/").port);
    expect(host).not.toBe(new URL(prismaDevUrl(TEST_SERVER) ?? "postgres://x:1/").port);
  });

  test("resetDb refuses an unmarked server even with a test label, and data survives", async () => {
    await expect(resetDb(url)).rejects.toThrow(/not a marked test database/);
    expect(await surviving()).toBe(2);
  });

  test("global setup refuses an unmarked server, migrates nothing, and data survives", async () => {
    await expect(prepareTestDatabase(url, { markIfEmpty: false })).rejects.toThrow(/not a marked test database/);
    await expect(prepareTestDatabase(url, { markIfEmpty: true })).rejects.toThrow(/already contains tables/);
    expect(await surviving()).toBe(2);
    const tables = await sql<{ tablename: string }>("SELECT tablename FROM pg_tables WHERE schemaname = 'public'");
    expect(tables.map((t) => t.tablename)).toEqual(["precious"]);
  });

  test("an empty database is only marked when marking is allowed", async () => {
    await sql("DROP TABLE precious");
    await expect(prepareTestDatabase(url, { markIfEmpty: false })).rejects.toThrow(/not a marked test database/);
    await sql(`CREATE SCHEMA ${MARKER_SCHEMA}`); // what marking creates
    await sql(`CREATE TABLE ${MARKER_TABLE} (id int PRIMARY KEY)`);
    await sql(`INSERT INTO ${MARKER_TABLE} VALUES (1)`);
    await sql("CREATE TABLE precious (id int PRIMARY KEY)");
    await sql("INSERT INTO precious VALUES (1)");
    await resetDb(url); // marked: allowed, and truncates
    expect(await surviving()).toBe(0);
    expect((await sql(`SELECT * FROM ${MARKER_TABLE}`)).length).toBe(1);
  });
});

describe("the database of check:database", () => {
  const NOT_EMPTY = /neither empty nor marked/;
  const things = () =>
    sql<{ name: string }>(`SELECT relname AS name FROM pg_class WHERE relnamespace IN (SELECT oid FROM pg_namespace WHERE nspname NOT LIKE 'pg\\_%' AND nspname NOT IN ('information_schema', '_prisma_dev_wal'))`);
  beforeEach(async () => {
    await sql(`DROP SCHEMA IF EXISTS ${MARKER_SCHEMA} CASCADE`);
    await sql("DROP TABLE IF EXISTS precious");
  });

  test.each([
    ["a table", "CREATE TABLE precious (id int PRIMARY KEY)", "DROP TABLE precious"],
    ["a table in another schema", "CREATE SCHEMA shop CREATE TABLE precious (id int)", "DROP SCHEMA shop CASCADE"],
    ["only a type", "CREATE TYPE mood AS ENUM ('ok')", "DROP TYPE mood"],
  ])("is refused and left alone if it has %s", async (_, create, drop) => {
    await sql(create);
    const before = await things();
    await expect(takeDatabase(url)).rejects.toThrow(NOT_EMPTY);
    await expect(leaveDatabase(url)).rejects.toThrow(/not marked/);
    expect(await things()).toEqual(before);
    expect(await sql(`SELECT 1 FROM pg_namespace WHERE nspname = '${MARKER_SCHEMA}'`)).toEqual([]);
    await sql(drop);
  });

  test("is empty again afterwards if it was empty, also after a run that died", async () => {
    await takeDatabase(url);
    await takeDatabase(url);
    await sql("CREATE TABLE made (id int PRIMARY KEY)");
    await sql("CREATE TYPE rule AS ENUM ('a')");
    await leaveDatabase(url);
    expect(await things()).toEqual([]);
    await takeDatabase(url); // so nothing else was left either
    await leaveDatabase(url);
  });

  test("is refused after a run that died, once anybody has written to it", async () => {
    await takeDatabase(url);
    await sql("CREATE TABLE users (id int PRIMARY KEY)");
    await sql(`CREATE TABLE "_prisma_migrations" (id int PRIMARY KEY)`);
    await sql(`INSERT INTO "_prisma_migrations" VALUES (1)`); // the check itself made these
    await takeDatabase(url);
    await sql("INSERT INTO users VALUES (7)");
    const before = await things();
    await expect(takeDatabase(url)).rejects.toThrow(/new, empty database/);
    expect(await things()).toEqual(before);
    expect(await sql("SELECT id FROM users")).toEqual([{ id: 7 }]);
    await sql("TRUNCATE users");
    await leaveDatabase(url);
  });

  test("is refused if it is the site's own, however its address is written", async () => {
    await expect(refuseSiteDatabase(url, [url])).rejects.toThrow(/DATABASE_URL/);
    const other = new URL(url);
    other.hostname = "127.0.0.1";
    other.searchParams.set("application_name", "x");
    await expect(refuseSiteDatabase(url, [other.toString()])).rejects.toThrow(/DATABASE_URL/);
    // Another address that leads to the same server, such as a pooler's.
    const proxy = await startProxy(url);
    await expect(refuseSiteDatabase(url, [proxy.url])).rejects.toThrow(/DATABASE_URL/);
    proxy.stop();
    expect(await things()).toEqual([]);
    await refuseSiteDatabase(url, [resolveTestDatabaseUrl(), "postgres://u:p@127.0.0.1:9/gone"]);
  });

  test("with the marker it is refused by db:deploy, which says what to do", async () => {
    // Not spawnSync: the database runs in this process and has to answer.
    const deploy = () =>
      new Promise<{ status: unknown; stderr: string }>((resolve) =>
        execFile("node", ["scripts/db-identity.mjs", "assert-deploy"], { env: { ...process.env, DATABASE_URL: url } }, (error, _stdout, stderr) =>
          resolve({ status: error ? error.code : 0, stderr }),
        ),
      );
    expect((await deploy()).status).toBe(0);
    await takeDatabase(url);
    const { status, stderr } = await deploy();
    expect(status).toBe(1);
    expect(stderr).toMatch(/marked as a test database[^]*new, empty database/);
    await leaveDatabase(url);
    expect(packageJson.scripts["db:deploy"]).toBe("node scripts/db-identity.mjs assert-deploy && prisma migrate deploy");
  });

  test("keeps its tables and its marker if it was marked before, without their rows", async () => {
    await sql(`CREATE SCHEMA ${MARKER_SCHEMA}`);
    await sql(`CREATE TABLE ${MARKER_TABLE} (id int PRIMARY KEY)`);
    await sql("CREATE TABLE precious (id int PRIMARY KEY)");
    await sql("INSERT INTO precious VALUES (1)");
    await takeDatabase(url);
    await leaveDatabase(url);
    expect(await surviving()).toBe(0);
    expect(await sql(`SELECT * FROM ${MARKER_TABLE}`)).toEqual([]);
  });
});

describe("resolving the named test server", () => {
  test("setup resolves the URL by server name and labels it", () => {
    const resolved = resolveTestDatabaseUrl();
    expect(new URL(resolved).searchParams.get("application_name")).toMatch(/test/);
  });
});

describe("sample data seeding", () => {
  test("is refused anywhere but the dealersites-dev server", async () => {
    await expect(assertDevServer(undefined)).rejects.toThrow();
    await expect(assertDevServer("postgres://u:p@db.example.com:5432/dealersites")).rejects.toThrow();
    await expect(assertDevServer(resolveTestDatabaseUrl())).rejects.toThrow();
    await expect(assertDevServer(url)).rejects.toThrow();
  });
});
