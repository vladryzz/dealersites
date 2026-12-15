import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { startPrismaDevServer, type Server } from "@prisma/dev";
import pg from "pg";
import { assertDevServer, MARKER_SCHEMA, MARKER_TABLE, prismaDevUrl, DEV_SERVER, TEST_SERVER } from "../scripts/db-identity.mjs";
import { resetDb } from "./helpers/db";
import { prepareTestDatabase } from "./helpers/global-setup";
import { resolveTestDatabaseUrl } from "./helpers/guard";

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
