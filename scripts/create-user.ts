// Creates a user of the portal, or gives an existing one a new password:
//   pnpm user pat@example.com --dealer aamotorpdx
//   pnpm user sam@example.com --owner
//   pnpm user pat@example.com                      (new password for an existing user)
// A new password leaves the authenticator app as it is. To let somebody set up a new one: pnpm reset-code <email>
// It asks for the password. Never put one in the command: the shell keeps a history.
import path from "node:path";
import { parseArgs } from "node:util";
import { hostPort } from "./db-identity.mjs";
import { askHidden } from "./ask-hidden";

const USAGE = "Usage: pnpm user <email> [--dealer <slug> | --owner]\nLeave both out to set a new password for an existing user.";

function readArguments() {
  try {
    const { values, positionals } = parseArgs({ allowPositionals: true, options: { dealer: { type: "string" }, owner: { type: "boolean" } } });
    if (positionals.length !== 1 || (values.dealer !== undefined && values.owner)) return null;
    return { email: positionals[0], dealerSlug: values.dealer, role: values.owner ? ("OWNER" as const) : values.dealer !== undefined ? ("DEALER" as const) : undefined };
  } catch {
    return null; // The error would repeat what was typed, which may be a password.
  }
}

async function main() {
  const user = readArguments();
  if (!user) throw new Error(USAGE);
  try {
    process.loadEnvFile(path.join(import.meta.dirname, "../.env"));
  } catch {} // no .env: DATABASE_URL may come from the shell
  if (!process.env.DATABASE_URL) throw new Error("DATABASE_URL is not set");
  console.log(`Database: ${hostPort(process.env.DATABASE_URL)}`);

  const { passwordProblem } = await import("@/auth/password");
  const { prisma } = await import("@/db/client");
  const { saveUser } = await import("@/auth/users");
  try {
    const password = await askHidden("New password: ");
    const problem = passwordProblem(password);
    if (problem) throw new Error(problem);
    if ((await askHidden("The same again: ")) !== password) throw new Error("The two passwords are different. Nothing was saved.");
    const saved = await saveUser({ ...user, password });
    if (!saved.ok) throw new Error(`${saved.problem} Nothing was saved.`);
    const who = saved.role === "OWNER" ? "owner" : `dealer user of ${saved.dealerSlug}`;
    console.log(saved.isNew ? `Created the ${who}. At the first login they set up an authenticator app on their phone.` : `Changed the password of the ${who}. They are signed out everywhere.`);
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((e) => {
  console.error(e instanceof Error ? e.message : "Failed");
  process.exit(1);
});
