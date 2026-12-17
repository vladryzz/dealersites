"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { resetSecondStep } from "@/auth/second-step";
import { currentUser, type SessionUser } from "@/auth/session";
import type { ConfirmState } from "@/components/portal/Confirm";
import { deleteEarly } from "@/credit/delete";
import { errorCode } from "@/credit/error-code";
import { prisma } from "@/db/client";
import { DATABASE_LIMITS_MS } from "@/db/limits";
import { takeLock } from "@/db/lock";
import { allDealers } from "@/dealers";
import { WebsiteState } from "@/generated/prisma/client";

// What only the owner can do. Each writes a line in OwnerAction.

const NOT_NOW = "That didn't work. Please try again in a minute.";
const SIGNED_OUT = "You aren't signed in any more. Load the page again.";

/** Runs it for the owner. Each action checks by itself who is asking: it can be called from anywhere. */
async function asOwner<T>(run: (owner: SessionUser) => Promise<T>): Promise<T | { problem: string }> {
  try {
    const user = await currentUser();
    return user?.role === "OWNER" ? await run(user) : { problem: SIGNED_OUT };
  } catch (error) {
    console.error("Owner's action failed", { code: errorCode(error) });
    return { problem: NOT_NOW };
  }
}

const GONE = { problem: "There is nothing to delete here any more. Load the page again." };

// Each ends with a redirect or makes its page anew, so that the page shows how things are now.

export async function deleteApplicationEarly(leadId: string): Promise<ConfirmState> {
  const result = await asOwner((owner) => deleteEarly(owner, leadId, { withLead: false }));
  if ("problem" in result) return result;
  if (result.state === "missing") return GONE;
  redirect(`/portal/leads/${leadId}`);
}

export async function deleteLead(leadId: string): Promise<ConfirmState> {
  const result = await asOwner((owner) => deleteEarly(owner, leadId, { withLead: true }));
  if ("problem" in result) return result;
  if (result.state === "missing") return GONE;
  redirect(`/admin/dealers/${result.dealerSlug}`);
}

/** Only for a dealer's login. An owner's is reset with `pnpm reset-code`, so that nobody at an owner's open screen can do it. */
export async function resetDealersSecondStep(userId: string): Promise<ConfirmState> {
  const result = await asOwner((owner) =>
    prisma.$transaction(async (tx) => {
      const user = await tx.user.findUnique({ where: { id: String(userId) }, select: { role: true, dealerSlug: true } });
      if (user?.role !== "DEALER") return { problem: "There is no such login any more. Load the page again." };
      await resetSecondStep(tx, userId);
      await tx.ownerAction.create({ data: { kind: "RESET_SECOND_STEP", byUserId: owner.id, dealerSlug: user.dealerSlug, targetUserId: userId } });
      return { dealerSlug: user.dealerSlug };
    }),
  );
  if ("problem" in result) return result;
  redirect(`/admin/dealers/${result.dealerSlug}`);
}

/** Switches a dealer's website. The state it has already changes nothing, so a double press counts once. */
export async function setWebsiteState(slug: string, state: WebsiteState): Promise<ConfirmState> {
  const result = await asOwner(async (owner) => {
    if (!allDealers().some((dealer) => dealer.slug === slug) || !Object.values(WebsiteState).includes(state)) {
      return { problem: "That can't be set. Load the page again." };
    }
    return prisma.$transaction(async (tx) => {
      // Two owners at once: the second one starts from what the first one set.
      if (!(await takeLock(tx, `website-state:${slug}`, DATABASE_LIMITS_MS.lock))) return { problem: NOT_NOW };
      const account = await tx.dealerAccount.findUnique({ where: { dealerSlug: slug } });
      if ((account?.websiteState ?? "ACTIVE") === state) return {};
      const now = new Date();
      const change = { websiteState: state, since: now };
      await tx.dealerAccount.upsert({ where: { dealerSlug: slug }, create: { dealerSlug: slug, ...change }, update: change });
      await tx.ownerAction.create({ data: { kind: "SET_WEBSITE_STATE", byUserId: owner.id, dealerSlug: slug, websiteState: state, at: now } });
      return {};
    });
  });
  // Not a redirect: that would build the page from scratch, and screen readers wouldn't hear of the change.
  if (!("problem" in result)) revalidatePath(`/admin/dealers/${slug}`);
  return result;
}
