// Encrypts everything that is stored again with a new key. See "Changing the encryption key" in the README:
//   pnpm rotate-key
// PII_ENCRYPTION_KEY has to be the new key and PII_ENCRYPTION_KEY_OLD the one before, here and on the host. It can be run
// as often as you like. Never put a key in the command: the shell keeps a history.
import path from "node:path";
import { hostPort } from "./db-identity.mjs";

async function main() {
  try {
    process.loadEnvFile(path.join(import.meta.dirname, "../.env"));
  } catch {} // no .env: the settings may come from the shell
  if (!process.env.DATABASE_URL) throw new Error("DATABASE_URL is not set");
  console.log(`Database: ${hostPort(process.env.DATABASE_URL)}`);

  const { isPiiKeyReady } = await import("@/credit/crypto");
  const { prisma } = await import("@/db/client");
  const { oneRunAtATime } = await import("@/db/run-lock");
  const { keyState } = await import("@/credit/key-check");
  const { rotateKey } = await import("@/credit/rotate");
  try {
    if (!isPiiKeyReady()) throw new Error("PII_ENCRYPTION_KEY is missing or not a valid key. Nothing was changed.");
    if ((await keyState()) === "wrong") throw new Error("Neither PII_ENCRYPTION_KEY nor PII_ENCRYPTION_KEY_OLD is the key that was used until now. Nothing was changed. If every copy of it is lost, see \"When the key is lost\" in the README.");
    const { applications, scans, apps, failed, unreadable } = await oneRunAtATime("rotate-key", rotateKey);
    console.log(`Encrypted again: ${applications} applications, ${scans} ID scans, ${apps} authenticator apps.`);
    if (unreadable > 0) console.log(`${unreadable} can't be read with either key. If you know a third one, add it to PII_ENCRYPTION_KEY_OLD and run this again.`);
    if (failed > 0) throw new Error(`${failed} failed, see above. Keep PII_ENCRYPTION_KEY_OLD and run this again.`);
    console.log("Run it once more 10 minutes after the new key went live. If that works too, remove PII_ENCRYPTION_KEY_OLD.");
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((e) => {
  console.error(e instanceof Error ? e.message : "Failed");
  process.exit(1);
});
