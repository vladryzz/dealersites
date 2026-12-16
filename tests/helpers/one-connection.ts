import { connect } from "@/db/connect";
import type { PrismaClient } from "@/generated/prisma/client";

// The local test server runs everything in one session and mixes up the answers to different queries that
// arrive together outside transactions. Postgres doesn't. So here the app's client (src/db/client.ts takes
// the one it finds) has one connection: whatever the app starts together waits in line. What depends on
// really simultaneous work is checked by `pnpm check:database`.
const shared = globalThis as unknown as { prisma?: PrismaClient };
shared.prisma ??= connect(process.env.DATABASE_URL!, 1);
