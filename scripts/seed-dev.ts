// Fills the local development database with the invented sample feed, through the same parse
// and import code the cron job uses, and adds two users to sign in with. Refuses any database but
// the dealersites-dev server.
import { readFileSync } from "node:fs";
import path from "node:path";
import { assertDevServer } from "./db-identity.mjs";

const DEALER_SLUG = "aamotorpdx";
const SAMPLE = path.join(import.meta.dirname, "../tests/fixtures/dealercenter-sample.csv");

/** Worth nothing: they exist only in the local development database. */
const SAMPLE_PASSWORD = "development-only";
const SAMPLE_USERS = [
  { email: "dealer@example.com", role: "DEALER", dealerSlug: DEALER_SLUG },
  { email: "owner@example.com", role: "OWNER" },
] as const;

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
  try {
    const { rows } = parseFeed(readFileSync(SAMPLE, "utf8"), getDealer(DEALER_SLUG).dealercenter.fieldMap);
    const result = await importInventory(DEALER_SLUG, rows);
    if (!result.ok) throw new Error(result.error);
    console.log(`Seeded ${DEALER_SLUG}: ${result.added} added, ${result.updated} updated, ${result.sold} marked sold.`);
    for (const user of SAMPLE_USERS) {
      const saved = await saveUser({ ...user, password: SAMPLE_PASSWORD });
      if (!saved.ok) throw new Error(saved.problem);
    }
    console.log("Added the sample users. Their emails and password are at the top of scripts/seed-dev.ts.");
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((e) => {
  console.error(e instanceof Error ? e.message : e);
  process.exit(1);
});
