import pg from "pg";

/** What we need of a pg.Client. */
type Connection = { connect(): Promise<unknown>; query(text: string, values: string[]): Promise<{ rows: { locked?: boolean }[] }>; end(): Promise<unknown> };

/**
 * Runs `work` unless a run of the same name is going on anywhere. The lock belongs to a connection of its own, so it
 * ends with the process, however that ends. If that connection breaks, so does the run: pg throws the error. Through a
 * connection pool the lock could end up on anybody's connection, so it takes the direct address.
 */
export async function oneRunAtATime<T>(name: string, work: () => Promise<T>, connection?: Connection): Promise<T> {
  const url = process.env.DATABASE_URL ?? "";
  if (/-pooler\./.test(url)) throw new Error('This needs the direct address of the database, the one without "-pooler". Nothing was changed.');
  const client = connection ?? new pg.Client({ connectionString: url });
  await client.connect();
  try {
    const { rows } = await client.query("SELECT pg_try_advisory_lock(hashtext($1)) AS locked", [name]);
    if (!rows[0]?.locked) throw new Error("This is already running somewhere else. Wait until that has ended. Nothing was changed.");
    return await work();
  } finally {
    await client.end();
  }
}
