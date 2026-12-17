import { enterCode } from "@/auth/second-step";
import { login } from "@/auth/session";
import { prisma } from "@/db/client";
import { currentCode, giveApp } from "./authenticator";

/** Both steps, as somebody whose app is set up. */
export async function signInFully(email: string, password: string): Promise<boolean> {
  await giveApp(await prisma.user.findUniqueOrThrow({ where: { email: email.trim().toLowerCase() } }));
  return (await login(email, password)).ok && (await enterCode(currentCode(), false)).ok;
}
