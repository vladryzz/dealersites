import { after } from "next/server";
import { prisma } from "@/db/client";
import type { DealerConfig } from "@/dealers";
import { Prisma } from "@/generated/prisma/client";
import { processLead } from "./process";
import { MAX_LEADS_PER_HOUR } from "./schema";

// Saving a lead, shared by every form. Not in submit.ts: whatever that file exports can be called by anyone.

type SavedLead = { id: string; firstName: string; email: string };
export type SaveResult = { ok: true; lead: SavedLead } | { ok: false; errors: Record<string, string> };

const HOUR_MS = 60 * 60 * 1000;
/** Also the answer for a key that belongs to another dealer, so it gives nothing away. */
export const BAD_KEY = { idempotencyKey: "This form is out of date. Please send it again." };

/** A form as it was sent: whose site it is on, and what tells a resend from an edited one. */
export type SentForm = {
  dealer: DealerConfig;
  /** The UUID made for one page view. */
  formKey: string;
  /** Depends on everything that was sent. Stored, so a hash of anything secret must be keyed. */
  contentHash: string;
  email: string;
};

/**
 * The stored key is the form's key plus a hash of what was sent. If a lead was saved but its answer
 * got lost, the visitor sends the same form again: unchanged, it finds its own row; corrected, it is
 * a lead of its own. The column is unique, so either way each version is saved once.
 */
const storedKeyOf = ({ formKey, contentHash }: SentForm) => `${formKey}:${contentHash}`;

/** The answer when this form was already used: by another dealer, or to send exactly this. */
async function alreadyUsed(db: Prisma.TransactionClient, form: SentForm): Promise<SaveResult | undefined> {
  const rows = await db.lead.findMany({
    where: { idempotencyKey: { startsWith: form.formKey } },
    select: { id: true, firstName: true, email: true, dealerSlug: true, idempotencyKey: true },
  });
  if (rows.some((row) => row.dealerSlug !== form.dealer.slug)) return { ok: false, errors: BAD_KEY };
  const same = rows.find((row) => row.idempotencyKey === storedKeyOf(form));
  return same && { ok: true, lead: { id: same.id, firstName: same.firstName, email: same.email } };
}

/** The answer to a form that must not be saved: it already was, or its address sent too many. */
export async function answerWithoutSaving(db: Prisma.TransactionClient, form: SentForm): Promise<SaveResult | undefined> {
  const earlier = await alreadyUsed(db, form);
  if (earlier) return earlier;
  const { dealer, email } = form;
  const recent = await db.lead.count({
    where: { dealerSlug: dealer.slug, email, createdAt: { gt: new Date(Date.now() - HOUR_MS) } },
  });
  if (recent < MAX_LEADS_PER_HOUR) return undefined;
  const text = `We already have several messages from you. Please call us at ${dealer.phone} and we can talk it through.`;
  return { ok: false, errors: { form: text } };
}

type LeadData = Omit<Prisma.LeadUncheckedCreateInput, "dealerSlug" | "idempotencyKey" | "email">;

/**
 * Saves a form as a lead, once, and has it processed after the response. `leadData` runs inside the
 * transaction, so whatever it or the lead's nested rows write is saved with the lead or not at all.
 */
export async function saveOnce(
  form: SentForm,
  leadData: (tx: Prisma.TransactionClient) => Promise<LeadData>,
): Promise<{ result: SaveResult; isNew: boolean }> {
  const { dealer, email } = form;
  try {
    const saved = await prisma.$transaction(async (tx): Promise<{ result: SaveResult; isNew: boolean }> => {
      // One lead at a time per address, so simultaneous ones can't all pass the hourly count.
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`submit-lead:${dealer.slug}:${email}`}))`;
      const answer = await answerWithoutSaving(tx, form);
      if (answer) return { result: answer, isNew: false };
      const lead = await tx.lead.create({
        data: { ...(await leadData(tx)), dealerSlug: dealer.slug, idempotencyKey: storedKeyOf(form), email },
        select: { id: true, firstName: true, email: true },
      });
      return { result: { ok: true, lead }, isNew: true };
    });
    const { result, isNew } = saved;
    if (isNew && result.ok) after(() => processLead(result.lead.id));
    return saved;
  } catch (error) {
    const code = error instanceof Prisma.PrismaClientKnownRequestError ? error.code : undefined;
    if (code === "P2002") {
      // The unique key was taken between our check and our insert: answer with the row that took it.
      const earlier = await alreadyUsed(prisma, form).catch(() => undefined);
      if (earlier) return { result: earlier, isNew: false };
    }
    // Never log the error itself: Prisma's messages can quote what the visitor typed.
    console.error("Lead could not be saved", { dealer: dealer.slug, code: code ?? "unknown" });
    return { result: { ok: false, errors: tryAgain(dealer) }, isNew: false };
  }
}

export const tryAgain = (dealer: DealerConfig) => ({
  form: `That did not go through. Please try again, or call us at ${dealer.phone}.`,
});
