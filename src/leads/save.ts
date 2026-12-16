import { after } from "next/server";
import { prisma } from "@/db/client";
import type { DealerConfig } from "@/dealers";
import { Prisma, type HoldReason, type RefusalRule } from "@/generated/prisma/client";
import { FORM_PATIENCE_MS, FORM_PLACES, LEAD_LIMITS } from "./limits";
import { processLead } from "./process";
import { noteRefusal } from "./refusals";
import { inTurn, TOO_BUSY } from "./turns";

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

type Counts = { email: number; visitor: number; hour: number; realHour: number; day: number; realDay: number; isResend: boolean };

/** How many leads there are already, and whether one of them is this very form. One query, and no rows are loaded. */
async function countLeads(db: Prisma.TransactionClient, form: SentForm): Promise<Counts> {
  const { email, visitor, dealerHour, dealerDay } = LEAD_LIMITS;
  // As text with a cast, so that the session's time zone plays no part.
  const within = (ms: number) => Prisma.sql`"createdAt" > CAST(${new Date(Date.now() - ms).toISOString()} AS timestamp)`;
  const longest = Math.max(...Object.values(LEAD_LIMITS).map(({ withinMs }) => withinMs));
  const isSameMailbox = Prisma.sql`regexp_replace(lower("email"), '^([^+@]+)[+][^@]*', '\\1') = ${mailboxOf(form.email)}`;
  const isReal = Prisma.sql`"heldReason" IS NULL`;
  const [counts] = await db.$queryRaw<Counts[]>`
    SELECT
      count(*) FILTER (WHERE ${within(email.withinMs)} AND ${isSameMailbox})::int AS "email",
      count(*) FILTER (WHERE ${within(visitor.withinMs)} AND "visitorKey" = ${form.visitorKey})::int AS "visitor",
      count(*) FILTER (WHERE ${within(dealerHour.withinMs)})::int AS "hour",
      count(*) FILTER (WHERE ${within(dealerHour.withinMs)} AND ${isReal})::int AS "realHour",
      count(*) FILTER (WHERE ${within(dealerDay.withinMs)})::int AS "day",
      count(*) FILTER (WHERE ${within(dealerDay.withinMs)} AND ${isReal})::int AS "realDay",
      coalesce(bool_or("idempotencyKey" = ${storedKeyOf(form)}), false) AS "isResend"
    FROM "Lead"
    WHERE "dealerSlug" = ${form.dealer.slug} AND ${within(longest)}`;
  return counts;
}

/** By which limit a form is refused. If by none, why it is held, or null. */
function verdictOn(counts: Counts, suspicion: HoldReason | null): { refusedBy: RefusalRule } | { refusedBy?: undefined; heldReason: HoldReason | null } {
  const { email, visitor, dealerHour, dealerDay } = LEAD_LIMITS;
  // This form is one more than there are.
  const rules = [
    { reason: "SAME_EMAIL", limit: email, held: counts.email, all: counts.email, refusesAny: true },
    { reason: "SAME_VISITOR", limit: visitor, held: counts.visitor, all: counts.visitor, refusesAny: true },
    { reason: "DEALER_HOUR", limit: dealerHour, held: counts.realHour, all: counts.hour, refusesAny: false },
    { reason: "DEALER_DAY", limit: dealerDay, held: counts.realDay, all: counts.day, refusesAny: false },
  ] as const;
  const heldReason = suspicion ?? rules.find(({ limit, held }) => held + 1 >= limit.heldFrom)?.reason ?? null;
  const refusedBy = rules.find(({ limit, all, refusesAny }) => all + 1 >= limit.refusedFrom && (refusesAny || heldReason))?.reason;
  return refusedBy ? { refusedBy } : { heldReason };
}

function refuse({ dealer }: SentForm, rule: RefusalRule): SaveResult {
  noteRefusal(dealer.slug, rule);
  if (rule === "BUSY") {
    const form = `We're very busy online right now, so this was not saved. Please send it again in a minute, or call us at ${dealer.phone}.`;
    return { ok: false, errors: { form } };
  }
  const isTheirs = rule === "SAME_EMAIL" || rule === "SAME_VISITOR";
  const why = isTheirs ? "We already have several messages from you." : "We can't take messages online right now.";
  return { ok: false, errors: { form: `${why} Please call us at ${dealer.phone} and we can talk it through.` } };
}

type Early = { answer: SaveResult } | { answer?: undefined; heldReason: HoldReason | null };

/**
 * What is known about a form before it is saved: the answer if it is refused as things are now. Takes no
 * lock and no transaction, so a flood of refused forms costs one short query each.
 */
async function checkEarly(form: SentForm): Promise<Early> {
  const { slug } = form.dealer;
  const terms = { places: FORM_PLACES.check, patienceMs: FORM_PATIENCE_MS.place, isFirst: form.suspicion === null };
  const early = await inTurn(`check:${slug}`, terms, async (): Promise<Early> => {
    const counts = await countLeads(prisma, form);
    const verdict = verdictOn(counts, form.suspicion);
    if (!verdict.refusedBy) return verdict;
    return { answer: (counts.isResend && (await alreadyUsed(prisma, form))) || refuse(form, verdict.refusedBy) };
  });
  return early === TOO_BUSY ? { answer: refuse(form, "BUSY") } : early;
}

/** The answer to a form that won't be saved, as far as that is known now. For a form with something to do before `saveOnce`. */
export const answerEarly = async (form: SentForm): Promise<SaveResult | undefined> =>
  (await checkEarly(form)).answer ?? (await alreadyUsed(prisma, form));

/** Waits for this dealer's lock until the transaction ends. False if another server held it for too long. */
async function lockDealer(tx: Prisma.TransactionClient, slug: string): Promise<boolean> {
  const giveUpAt = performance.now() + FORM_PATIENCE_MS.lock;
  for (;;) {
    const [{ isOurs }] = await tx.$queryRaw<{ isOurs: boolean }[]>`SELECT pg_try_advisory_xact_lock(hashtext(${`submit-lead:${slug}`})) AS "isOurs"`;
    if (isOurs) return true;
    if (performance.now() >= giveUpAt) return false;
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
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
  type Saved = { result: SaveResult; isNew: boolean } | { refusedBy: RefusalRule };
  try {
    const early = await checkEarly(form);
    if (early.answer) return { result: early.answer, isNew: false };
    // One lead at a time per dealer, so simultaneous ones can't all pass the same count. First by a line on
    // this server, then by a lock for all servers: so at most one connection of ours waits for a dealer.
    const terms = { places: FORM_PLACES.save, patienceMs: FORM_PATIENCE_MS.place, isFirst: early.heldReason === null };
    const saved = await inTurn(`save:${dealer.slug}`, terms, () =>
      prisma.$transaction(async (tx): Promise<Saved> => {
        if (!(await lockDealer(tx, dealer.slug))) return { refusedBy: "BUSY" };
        const earlier = await alreadyUsed(tx, form);
        if (earlier) return { result: earlier, isNew: false };
        const verdict = verdictOn(await countLeads(tx, form), form.suspicion);
        if (verdict.refusedBy) return verdict;
        const { heldReason } = verdict;
        const lead = await tx.lead.create({
          data: {
            ...(await leadData(tx)),
            dealerSlug: dealer.slug, idempotencyKey: storedKeyOf(form), email, visitorKey, heldReason,
            ...(heldReason && { nextAttemptAt: null }),
          },
          select: SAVED,
        });
        return { result: { ok: true, lead }, isNew: true };
      }),
    );
    if (saved === TOO_BUSY) return { result: refuse(form, "BUSY"), isNew: false };
    if ("refusedBy" in saved) return { result: refuse(form, saved.refusedBy), isNew: false };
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
