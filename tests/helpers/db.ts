import pg from "pg";
import { assertTestDatabaseUrl, verifyOrMarkTestDatabase } from "./guard";

export { assertTestDatabaseUrl };

/**
 * Truncates every application table. Refuses unless the URL looks like a test database AND the
 * live server carries the test marker, so it can never wipe development or production data.
 */
export async function resetDb(url: string | undefined = process.env.DATABASE_URL): Promise<void> {
  assertTestDatabaseUrl(url);
  await verifyOrMarkTestDatabase(url!); // never marks here: markIfEmpty is false
  const client = new pg.Client({ connectionString: url });
  await client.connect();
  try {
    const { rows } = await client.query<{ tablename: string }>(
      `SELECT tablename FROM pg_tables
       WHERE schemaname = 'public' AND tablename <> '_prisma_migrations'`,
    );
    if (rows.length === 0) return;
    const list = rows.map((t) => `"public"."${t.tablename}"`).join(", ");
    await client.query(`TRUNCATE TABLE ${list} RESTART IDENTITY CASCADE`);
  } finally {
    await client.end();
  }
}
