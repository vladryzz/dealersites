// Fills the local development database with the invented sample feed, through the same parse
// and import code the cron job uses, and adds two users to sign in with. Refuses any database but
// the dealersites-dev server.
//
// How to get in, at http://app.localhost:3000:
//   1. dealer@example.com or owner@example.com, both with the password development-only
//   2. the six digits that `pnpm db:code` prints
// Both users' authenticator app is set up already, with a key that is no secret (scripts/sample-users.ts). To see how
// somebody sets up their own app, run `pnpm reset-code dealer@example.com` and sign in. Seeding again undoes that.
import { readFileSync } from "node:fs";
import path from "node:path";
import { assertDevServer } from "./db-identity.mjs";
import { SAMPLE_APP_KEY, SAMPLE_PASSWORD, SAMPLE_USERS } from "./sample-users";

const DEALER_SLUG = "aamotorpdx";
const SAMPLE = path.join(import.meta.dirname, "../tests/fixtures/dealercenter-sample.csv");

async function main() {
  try {
    process.loadEnvFile(path.join(import.meta.dirname, "../.env"));
  } catch {} // no .env: DATABASE_URL may come from the shell
  await assertDevServer(process.env.DATABASE_URL);

  // Loaded only after the check, because importing the client reads DATABASE_URL.
  const { prisma } = await import("@/db/client");
  const { getDealer } = await import("@/dealers");
  const { parseFeed } = await import("@/inventory/feed");
  const { importInventory } = await import("@/inventory/import");
  const { saveUser } = await import("@/auth/users");
  const { setAppKey } = await import("@/auth/second-step");
  try {
    const { rows } = parseFeed(readFileSync(SAMPLE, "utf8"), getDealer(DEALER_SLUG).dealercenter.fieldMap);
    const result = await importInventory(DEALER_SLUG, rows);
    if (!result.ok) throw new Error(result.error);
    console.log(`Seeded ${DEALER_SLUG}: ${result.added} added, ${result.updated} updated, ${result.sold} marked sold.`);
    for (const user of SAMPLE_USERS) {
      const saved = await saveUser({ ...user, password: SAMPLE_PASSWORD });
      if (!saved.ok) throw new Error(saved.problem);
      await setAppKey(user.email, SAMPLE_APP_KEY);
    }
    console.log("Added the sample users. How to sign in is at the top of scripts/seed-dev.ts.");
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((e) => {
  console.error(e instanceof Error ? e.message : e);
  process.exit(1);
});
