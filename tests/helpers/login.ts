import { enterCode } from "@/auth/second-step";
import { login } from "@/auth/session";
import { codeAt, fromBase32, stepAt } from "@/auth/totp";
import { encryptPII } from "@/credit/crypto";
import { prisma } from "@/db/client";

/** The key of every test user's authenticator app. */
export const TEST_SECRET = "GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ";

/** The code the app shows now, or `steps` times 30 seconds later. */
export const currentCode = (secret = TEST_SECRET, steps = 0) => codeAt(fromBase32(secret), stepAt(Date.now()) + steps);

/** What `confirmSetup` would have saved for this user. */
export const appFor = (userId: string) => ({
  totpSecret: encryptPII(TEST_SECRET, { kind: "totp", userId }),
  totpSetUpAt: new Date("2026-12-01T12:00:00Z"),
  totpLastStep: null,
});
/** Gives a user the app. Used again, it lets them use the same code once more. */
export const giveApp = (user: { id: string }) => prisma.user.update({ where: { id: user.id }, data: appFor(user.id) });

/** Both steps, as somebody whose app is set up. */
export async function signInFully(email: string, password: string): Promise<boolean> {
  await giveApp(await prisma.user.findUniqueOrThrow({ where: { email: email.trim().toLowerCase() } }));
  return (await login(email, password)).ok && (await enterCode(currentCode(), false)).ok;
}
