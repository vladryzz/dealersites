import { z } from "zod";
import { prisma } from "@/db/client";
import { allDealers } from "@/dealers";
import type { Role } from "@/generated/prisma/client";
import { hashPassword, passwordProblem } from "./password";
import { normalizeEmail } from "./session";

type NewUser = { email: string; password: string; role?: Role; dealerSlug?: string };
type Saved = { ok: true; isNew: boolean; role: Role; dealerSlug: string | null } | { ok: false; problem: string };

/**
 * Creates a user, or gives an existing one a new password, which signs them out everywhere. Who an
 * existing user is never changes here: a mistyped email must not turn a dealer into an owner.
 */
export async function saveUser({ email: typed, password, role, dealerSlug }: NewUser): Promise<Saved> {
  const refuse = (problem: string): Saved => ({ ok: false, problem });
  const email = normalizeEmail(typed);
  if (!z.regexes.email.test(email)) return refuse("That is not an email address.");
  const problem = passwordProblem(password);
  if (problem) return refuse(problem);

  const existing = await prisma.user.findUnique({ where: { email } });
  if (existing) {
    if ((role && role !== existing.role) || (dealerSlug && dealerSlug !== existing.dealerSlug)) {
      return refuse(`This user exists as ${existing.role}${existing.dealerSlug ? ` of ${existing.dealerSlug}` : ""}. Leave the role out to reset the password.`);
    }
    await prisma.user.update({ where: { id: existing.id }, data: { passwordHash: await hashPassword(password) } });
    return { ok: true, isNew: false, role: existing.role, dealerSlug: existing.dealerSlug };
  }

  if (!role) return refuse("This user is new, so a role is needed.");
  if (role === "OWNER" && dealerSlug) return refuse("An owner has no dealer.");
  if (role === "DEALER" && !allDealers().some(({ slug }) => slug === dealerSlug)) {
    return refuse(`There is no dealer "${dealerSlug ?? ""}". Known: ${allDealers().map(({ slug }) => slug).join(", ")}.`);
  }
  const user = await prisma.user.create({ data: { email, role, dealerSlug, passwordHash: await hashPassword(password) } });
  return { ok: true, isNew: true, role: user.role, dealerSlug: user.dealerSlug };
}
