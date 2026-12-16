import { PrismaPg } from "@prisma/adapter-pg";
import pg from "pg";
import { PrismaClient } from "@/generated/prisma/client";
import { DATABASE_LIMITS_MS as LIMITS } from "./limits";

// On BEGIN and not for the whole connection: a pooler refuses settings at the start of a connection, and
// would pass on those made later to whoever gets the connection next.
const BEGIN = [
  "BEGIN",
  `SET LOCAL statement_timeout = ${LIMITS.statement}`,
  `SET LOCAL lock_timeout = ${LIMITS.lock}`,
  `SET LOCAL idle_in_transaction_session_timeout = ${LIMITS.idleInTransaction}`,
].join("; ");

/** The codes are what Prisma takes for a timeout of the connection. */
const noAnswer = () => Object.assign(new Error("The database did not answer"), { code: "ETIMEDOUT", errno: -60, syscall: "read" });

/**
 * Connections that are closed when an answer takes too long. pg has a setting for that too, but with it
 * the dead connection stays open, and after a transaction it would be used again.
 */
function limitedClient() {
  const open = new Set<LimitedClient>();

  return class LimitedClient extends pg.Client {
    #timer: ReturnType<typeof setTimeout> | undefined;

    constructor(config?: pg.ClientConfig) {
      super(config);
      const ask = this.query.bind(this) as (...args: unknown[]) => unknown;
      this.query = ((query: unknown, ...rest: unknown[]) => {
        this.#timer ??= setTimeout(() => this.giveUp(), LIMITS.query);
        return ask(isBegin(query) ? { ...query, text: BEGIN } : query, ...rest);
      }) as typeof this.query;
      const isAnswered = () => {
        clearTimeout(this.#timer);
        this.#timer = undefined;
      };
      this.on("drain", isAnswered);
      this.on("end", () => {
        isAnswered();
        open.delete(this);
      });
      open.add(this);
    }

    /** What silenced this connection has probably silenced the idle ones too, so nobody should have to find out. */
    giveUp() {
      for (const client of open) if (client === this || client.#isIdle()) client.#close();
    }

    #isIdle() {
      return this.#timer === undefined && this.getTransactionStatus() === "I";
    }

    /** Whoever waits for it gets the error, and the pool lets go of it. */
    #close() {
      (this as unknown as { connection: { stream: { destroy(error: Error): void } } }).connection.stream.destroy(noAnswer());
    }
  };
}
type LimitedClient = InstanceType<ReturnType<typeof limitedClient>>;

const isBegin = (query: unknown): query is { text: string } => (query as { text?: unknown } | null)?.text === "BEGIN";

/** The app's way to the database. `connections` is the most it opens at a time. */
export function connect(connectionString: string, connections = 10): PrismaClient {
  return new PrismaClient({
    adapter: new PrismaPg({
      connectionString,
      max: connections,
      connectionTimeoutMillis: LIMITS.connect,
      keepAlive: true,
      Client: limitedClient(),
    }),
    transactionOptions: { maxWait: LIMITS.connect, timeout: LIMITS.transaction },
  });
}
