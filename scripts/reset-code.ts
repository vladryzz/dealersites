// Lets somebody set up a new authenticator app at their next login, when their phone and their recovery codes are gone:
//   pnpm reset-code sam@example.com
// For an owner this is the only way. For a dealer the owner's page has a button too. Until they have signed in, their
// password alone is enough, so do it only for somebody you have spoken with, and have them sign in right away.
import path from "node:path";
import { hostPort } from "./db-identity.mjs";

async function main() {
  const [email, ...rest] = process.argv.slice(2);
  if (!email || email.startsWith("-") || rest.length > 0) throw new Error("Usage: pnpm reset-code <email>");
  try {
    process.loadEnvFile(path.join(import.meta.dirname, "../.env"));
  } catch {} // no .env: DATABASE_URL may come from the shell
  if (!process.env.DATABASE_URL) throw new Error("DATABASE_URL is not set");
  console.log(`Database: ${hostPort(process.env.DATABASE_URL)}`);

  const { prisma } = await import("@/db/client");
  const { resetByEmail } = await import("@/auth/second-step");
  try {
    const role = await resetByEmail(email);
    if (!role) throw new Error("There is no such user. Nothing was changed.");
    console.log(`Done. The ${role === "OWNER" ? "owner" : "dealer user"} is signed out everywhere and sets up a new app at the next login.`);
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((e) => {
  console.error(e instanceof Error ? e.message : "Failed");
  process.exit(1);
});
