import { prisma } from "@/db/client";

const DAY_MS = 24 * 60 * 60_000;

/** For the owner only: who can sign in, to one dealer's leads or as an owner, and what their login did lately. */
export async function listPeople(whose: { dealerSlug: string } | { role: "OWNER" }, now: Date) {
  const users = await prisma.user.findMany({
    where: whose,
    orderBy: { email: "asc" },
    select: {
      id: true,
      email: true,
      totpSetUpAt: true,
      logins: { where: { ok: true, step: { not: "PASSWORD" } }, orderBy: { at: "desc" }, take: 1, select: { at: true } },
      recoveryCodes: { where: { usedAt: null }, select: { id: true } },
    },
  });
  const dayAgo = new Date(now.getTime() - DAY_MS);
  const people = [];
  for (const { id, email, totpSetUpAt, logins, recoveryCodes } of users) {
    people.push({
      id,
      email,
      hasSecondStep: totpSetUpAt !== null,
      recoveryCodesLeft: recoveryCodes.length,
      lastLogin: logins[0]?.at ?? null,
      wrongTries: await prisma.loginEvent.count({ where: { userId: id, ok: false, at: { gt: dayAgo } } }),
      opened: (await prisma.creditAppAccess.findMany({ where: { userId: id, at: { gt: dayAgo } }, distinct: ["creditAppId"], select: { id: true } })).length,
    });
  }
  return people;
}

export type Person = Awaited<ReturnType<typeof listPeople>>[number];
