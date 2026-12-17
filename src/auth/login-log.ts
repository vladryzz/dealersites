import { prisma } from "@/db/client";
import type { LoginStep } from "@/generated/prisma/client";

const KEPT_DAYS = 365;

/**
 * Writes down a password or code that was checked: who, when, and whether it was right. Never what was typed, also not
 * an email that nobody has. If this can't be written, nobody is signed in.
 */
export const noteLogin = (userId: string | null, step: LoginStep, ok: boolean) =>
  prisma.loginEvent.create({ data: { userId, step, ok }, select: { id: true } });

/** For the daily purge. */
export async function deleteOldLogins(): Promise<number> {
  const { count } = await prisma.loginEvent.deleteMany({ where: { at: { lt: new Date(Date.now() - KEPT_DAYS * 24 * 60 * 60_000) } } });
  return count;
}
