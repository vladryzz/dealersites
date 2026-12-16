import { after } from "next/server";
import { prisma } from "@/db/client";
import type { DealerConfig } from "@/dealers";
import { Prisma, type HoldReason } from "@/generated/prisma/client";
import { LEAD_LIMITS } from "./limits";
import { processLead } from "./process";

// Saving a lead, shared by every form. Not in submit.ts: whatever that file exports can be called by anyone.

type SavedLead = { id: string; firstName: string; email: string; heldReason: HoldReason | null };
export type SaveResult = { ok: true; lead: SavedLead } | { ok: false; errors: Record<string, string> };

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
  /** What is odd about this form (bot-check.ts) and whose it is (visitor/key.ts). Neither tells a resend from an edit. */
  suspicion: HoldReason | null;
  visitorKey: string | null;
};

/**
 * The stored key is the form's key plus a hash of what was sent. If a lead was saved but its answer
 * got lost, the visitor sends the same form again: unchanged, it finds its own row; corrected, it is
 * a lead of its own. The column is unique, so either way each version is saved once.
 */
const storedKeyOf = ({ formKey, contentHash }: SentForm) => `${formKey}:${contentHash}`;

const SAVED = { id: true, firstName: true, email: true, heldReason: true } as const;

/** The answer when this form was already used: by another dealer, or to send exactly this. */
async function alreadyUsed(db: Prisma.TransactionClient, form: SentForm): Promise<SaveResult | undefined> {
  const rows = await db.lead.findMany({
    where: { idempotencyKey: { startsWith: form.formKey } },
    select: { ...SAVED, dealerSlug: true, idempotencyKey: true },
  });
  if (rows.some((row) => row.dealerSlug !== form.dealer.slug)) return { ok: false, errors: BAD_KEY };
  const same = rows.find((row) => row.idempotencyKey === storedKeyOf(form));
  return same && { ok: true, lead: { id: same.id, firstName: same.firstName, email: same.email, heldReason: same.heldReason } };
}

/** Everything before the @ up to a "+": testy+cars@example.com is the mailbox of testy@example.com. */
const mailboxOf = (email: string) => email.toLowerCase().replace(/^([^+@]+)\+[^@]*/, "$1");

/** Whether one more lead is still fine, is held and why, or is refused. */
async function checkLimits(db: Prisma.TransactionClient, form: SentForm): Promise<HoldReason | "ok" | "refused" | "refused for all"> {
  const { email, visitor, dealerHour, dealerDay } = LEAD_LIMITS;
  const now = Date.now();
  const since = now - Math.max(...Object.values(LEAD_LIMITS).map((limit) => limit.withinMs));
  const saved = await db.lead.findMany({
    where: { dealerSlug: form.dealer.slug, createdAt: { gt: new Date(since) } },
    orderBy: { createdAt: "desc" },
    take: dealerDay.refusedFrom, // from here on the answer is the same
    select: { email: true, visitorKey: true, createdAt: true },
  });
  const mailbox = mailboxOf(form.email);
  const rules = [
    { limit: email, reason: "SAME_EMAIL", counts: (lead: (typeof saved)[number]) => mailboxOf(lead.email) === mailbox },
    { limit: visitor, reason: "SAME_VISITOR", counts: (lead) => form.visitorKey !== null && lead.visitorKey === form.visitorKey },
    { limit: dealerHour, reason: "DEALER_HOUR", counts: () => true },
    { limit: dealerDay, reason: "DEALER_DAY", counts: () => true },
  ] as const satisfies { limit: object; reason: HoldReason; counts: (lead: (typeof saved)[number]) => boolean }[];
  /** Which lead this one would be. */
  const reached = rules.map(({ limit, reason, counts }) => {
    const number = 1 + saved.filter((lead) => lead.createdAt.getTime() > now - limit.withinMs && counts(lead)).length;
    return { reason, isHeld: number >= limit.heldFrom, isRefused: number >= limit.refusedFrom };
  });
  const refused = reached.find(({ isRefused }) => isRefused);
  if (refused) return refused.reason === "SAME_EMAIL" || refused.reason === "SAME_VISITOR" ? "refused" : "refused for all";
  return reached.find(({ isHeld }) => isHeld)?.reason ?? "ok";
}

/**
 * The answer to a form that isn't saved, because it already was or came after too many. For any other, why
 * it is held, or null.
 */
export async function checkForm(
  db: Prisma.TransactionClient,
  form: SentForm,
): Promise<{ answer: SaveResult } | { answer?: undefined; heldReason: HoldReason | null }> {
  const earlier = await alreadyUsed(db, form);
  if (earlier) return { answer: earlier };
  const verdict = await checkLimits(db, form);
  if (verdict === "refused" || verdict === "refused for all") {
    const why = verdict === "refused" ? "We already have several messages from you." : "We can't take messages online right now.";
    return { answer: { ok: false, errors: { form: `${why} Please call us at ${form.dealer.phone} and we can talk it through.` } } };
  }
  return { heldReason: form.suspicion ?? (verdict === "ok" ? null : verdict) };
}

type LeadData = Omit<Prisma.LeadUncheckedCreateInput, "dealerSlug" | "idempotencyKey" | "email" | "heldReason" | "visitorKey" | "nextAttemptAt">;

/**
 * Saves a form as a lead, once, and has it processed after the response unless it is held.
 * `leadData` runs inside the transaction, so whatever it or the lead's nested rows write is saved with
 * the lead or not at all.
 */
export async function saveOnce(
  form: SentForm,
  leadData: (tx: Prisma.TransactionClient) => Promise<LeadData>,
): Promise<{ result: SaveResult; isNew: boolean }> {
  const { dealer, email, visitorKey } = form;
  try {
    const saved = await prisma.$transaction(async (tx): Promise<{ result: SaveResult; isNew: boolean }> => {
      // One lead at a time per dealer, so simultaneous ones can't all pass the same count.
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`submit-lead:${dealer.slug}`}))`;
      const checked = await checkForm(tx, form);
      if (checked.answer) return { result: checked.answer, isNew: false };
      const { heldReason } = checked;
      const lead = await tx.lead.create({
        data: {
          ...(await leadData(tx)),
          dealerSlug: dealer.slug, idempotencyKey: storedKeyOf(form), email, visitorKey, heldReason,
          ...(heldReason && { nextAttemptAt: null }),
        },
        select: SAVED,
      });
      return { result: { ok: true, lead }, isNew: true };
    });
    const { result, isNew } = saved;
    if (isNew && result.ok && !result.lead.heldReason) after(() => processLead(result.lead.id));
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
