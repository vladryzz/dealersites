// Only when every copy of PII_ENCRYPTION_KEY is gone: accepts the new key that is set now. See "When the key is lost" in
// the README. It shows what is lost and asks before it changes anything:
//   pnpm accept-lost-key
import path from "node:path";
import { createInterface } from "node:readline/promises";
import { hostPort } from "./db-identity.mjs";

const PHRASE = "the old key is lost";

async function main() {
  if (!process.stdin.isTTY) throw new Error("Run this in a terminal: it has to ask you first.");
  try {
    process.loadEnvFile(path.join(import.meta.dirname, "../.env"));
  } catch {} // no .env: the settings may come from the shell
  if (!process.env.DATABASE_URL) throw new Error("DATABASE_URL is not set");
  console.log(`Database: ${hostPort(process.env.DATABASE_URL)}`);

  const { prisma } = await import("@/db/client");
  const { oneRunAtATime } = await import("@/db/run-lock");
  const { acceptLostKey, whatIsLost } = await import("@/credit/lost-key");
  try {
    await oneRunAtATime("rotate-key", async () => {
      const { applications, scans, logins } = await whatIsLost();
      console.log(`
With this key nobody can read:
  ${applications} stored credit applications, ${scans} of them with an ID photo.
  The dealers have to ask these shoppers to apply again.
${logins} logins need a new authenticator app. They are signed out, their recovery codes stop working, and until they have
signed in again their password alone is enough. So have everybody sign in right away.

If there is any copy of the old key, stop here and put it back instead: then nothing is lost.
`);
      const terminal = createInterface({ input: process.stdin, output: process.stdout });
      const answer = await terminal.question(`To go on, type "${PHRASE}": `).finally(() => terminal.close());
      if (answer.trim().toLowerCase() !== PHRASE) throw new Error("Nothing was changed.");
      await acceptLostKey();
      console.log("Done. The new key is the right one now. Keep two copies of it in two different places.");
    });
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((e) => {
  console.error(e instanceof Error ? e.message : "Failed");
  process.exit(1);
});
