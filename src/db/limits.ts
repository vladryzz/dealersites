/**
 * How long the app waits for the database. A connection can go dead without a word (a failover, a dropped
 * network path), and without these a query on it waits for minutes.
 *
 * They are for the app's own connections (connect.ts). `prisma migrate` makes its own, so no migration is
 * cut off.
 */
export const DATABASE_LIMITS_MS = {
  /** To open a connection, or to get a free one. */
  connect: 3_000,
  /** For the answer to one query. Then the connection is closed, and the idle ones with it. */
  query: 5_000,
  /** The server's own limits within a transaction, for when it can't tell that we are gone. */
  statement: 4_500,
  /** For a lock that somebody else holds, such as the one of a login or of the email about held leads. */
  lock: 3_000,
  /** With nothing to do in an open transaction. Deleting an ID scan waits 10 seconds for the storage. */
  idleInTransaction: 20_000,
  /**
   * The same while a dealer's leads or cars are locked (lock.ts). Longer than `query`, so that a dead connection
   * is first closed from here: on the local Prisma server this limit stops the whole server.
   */
  idleWithLock: 8_000,
  /** A whole transaction, unless it says otherwise. */
  transaction: 5_000,
};
