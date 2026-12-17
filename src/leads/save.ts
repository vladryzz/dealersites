import { after } from "next/server";
import { prisma } from "@/db/client";
import { takeLock } from "@/db/lock";
import type { DealerConfig } from "@/dealers";
import { Prisma, type HoldReason, type RefusalRule } from "@/generated/prisma/client";
import { FORM_LIMITS_MS, FORM_PLACES, LEAD_LIMITS } from "./limits";
import { processLead } from "./process";
import { countRefusal, noteRefusal } from "./refusals";
import { inTurn, TOO_BUSY, TOO_LATE } from "./turns";

// Saving a lead, shared by every form. Not in submit.ts: whatever that file exports can be called by anyone.

type SavedLead = { id: string; firstName: string; email: string; heldReason: HoldReason | null };
export type SaveResult = { ok: true; lead: SavedLead } | { ok: false; errors: Record<string, string> };

/** Also the answer for a key that belongs to another dealer, so it gives nothing away. */
export const BAD_KEY = { idempotencyKey: "This form is out of date. Please send it again." };

/** A form as it was sent: whose site it is on, and what tells a resend from an edited one. */
export type SentForm = {
  dealer: DealerConfig;
  /** When it reached us. The promised 30 seconds count from here, not from when its turn to be saved came. */
  sentAt: Date;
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
function verdictOn(counts: Counts, suspicion: HoldReason | null): { refusedBy?: RefusalRule; heldReason: HoldReason | null } {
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
  return { refusedBy, heldReason };
}

function refuse({ dealer }: SentForm, rule: RefusalRule): SaveResult {
  noteRefusal(dealer.slug, rule);
  if (rule === "BUSY") return { ok: false, errors: unconfirmed(dealer) };
  const isTheirs = rule === "SAME_EMAIL" || rule === "SAME_VISITOR";
  const why = isTheirs ? "We already have several messages from you." : "We can't take messages online right now.";
  return { ok: false, errors: { form: `${why} Please call us at ${dealer.phone} and we can talk it through.` } };
}

/** Not "this was not saved": the answer to an earlier try may have got lost, or this one may still be saved. */
export const unconfirmed = (dealer: DealerConfig) => ({
  form: `We couldn't confirm that we got this. Please send it again in a minute, or call us at ${dealer.phone}.`,
});

/** The log of every form that may or may not have been saved. Never the error: Prisma's messages can quote what the visitor typed. */
const logUnsure = ({ dealer }: SentForm, code: string) => console.error("Lead not confirmed", { dealer: dealer.slug, code });

type Early = { answer: SaveResult; isBusy?: boolean } | { answer?: undefined; heldReason: HoldReason | null };

/**
 * What is known about a form before it is saved: the answer if it is refused as things are now. Takes no
 * lock and no transaction, so a flood of refused forms costs one short query each.
 */
async function checkEarly(form: SentForm, { alsoUsed = false } = {}): Promise<Early> {
  const terms = { places: FORM_PLACES.check, patienceMs: FORM_LIMITS_MS.place, workMs: FORM_LIMITS_MS.check, isFirst: form.suspicion === null };
  const early = await inTurn(`check:${form.dealer.slug}`, terms, async () => {
    const counts = await countLeads(prisma, form);
    const { refusedBy, heldReason } = verdictOn(counts, form.suspicion);
    const earlier = alsoUsed || (refusedBy && counts.isResend) ? await alreadyUsed(prisma, form) : undefined;
    return { earlier, refusedBy, heldReason };
  });
  if (early === TOO_LATE) logUnsure(form, "timeout");
  if (early === TOO_BUSY || early === TOO_LATE) return { answer: refuse(form, "BUSY"), isBusy: true };
  if (early.earlier) return { answer: early.earlier };
  if (early.refusedBy) return { answer: refuse(form, early.refusedBy) };
  return { heldReason: early.heldReason };
}

/** The answer to a form that won't be saved, as far as that is known now. For a form with something to do before `saveOnce`. */
export const answerEarly = async (form: SentForm): Promise<SaveResult | undefined> => (await checkEarly(form, { alsoUsed: true })).answer;

type LeadData = Omit<Prisma.LeadUncheckedCreateInput, "dealerSlug" | "idempotencyKey" | "email" | "heldReason" | "visitorKey" | "createdAt" | "nextAttemptAt">;

/**
 * Saves a form as a lead, once, and has it processed after the response unless it is held.
 * `leadData` runs inside the transaction, so whatever it or the lead's nested rows write is saved with
 * the lead or not at all. `settled` if the answer is `unconfirmed`: the form may be saved all the same, and
 * once that has ended nothing of this attempt is running any more. If that was a fault of ours and not
 * a limit, `wasSaved` waits for that end and says whether the form is saved, as far as anybody can tell.
 */
export async function saveOnce(
  form: SentForm,
  leadData: (tx: Prisma.TransactionClient) => Promise<LeadData>,
): Promise<{ result: SaveResult; isNew: boolean; settled?: Promise<unknown>; wasSaved?: () => Promise<boolean> }> {
  const { dealer, email, visitorKey } = form;
  let saving: Promise<Saved> | undefined;
  const unsure = (code: string) => {
    logUnsure(form, code);
    const settled = Promise.resolve(saving).catch(() => {});
    if (saving) after(() => settled.then(() => finishUnsure(form, { isTimeout: code === "timeout" })));
    const wasSaved = () => settled.then(() => alreadyUsed(prisma, form)).then(Boolean, () => false);
    return { result: { ok: false, errors: unconfirmed(dealer) } as const, isNew: false, settled, wasSaved };
  };
  try {
    const early = await checkEarly(form);
    if (early.answer) return { result: early.answer, isNew: false, ...(early.isBusy && { settled: Promise.resolve() }) };
    // One lead at a time per dealer, so simultaneous ones can't all pass the same count. First by a line on
    // this server, then by a lock for all servers: so at most one connection of ours waits for a dealer.
    const terms = { places: FORM_PLACES.save, patienceMs: FORM_LIMITS_MS.place, workMs: FORM_LIMITS_MS.save, isFirst: early.heldReason === null };
    const saved = await inTurn(`save:${dealer.slug}`, terms, () => {
      saving = prisma.$transaction(
        async (tx): Promise<Saved> => {
          if (!(await takeLock(tx, `submit-lead:${dealer.slug}`, FORM_LIMITS_MS.lock))) return { refusedBy: "BUSY" };
          const earlier = await alreadyUsed(tx, form);
          if (earlier) return { result: earlier, isNew: false };
          const { refusedBy, heldReason } = verdictOn(await countLeads(tx, form), form.suspicion);
          if (refusedBy) return { refusedBy };
          const lead = await tx.lead.create({
            data: {
              ...(await leadData(tx)),
              dealerSlug: dealer.slug, idempotencyKey: storedKeyOf(form), email, visitorKey, heldReason, createdAt: form.sentAt,
              ...(heldReason && { nextAttemptAt: null }),
            },
            select: SAVED,
          });
          return { result: { ok: true, lead }, isNew: true };
        },
        // So at most a few seconds after the visitor's answer it is settled.
        { maxWait: FORM_LIMITS_MS.lock, timeout: FORM_LIMITS_MS.save },
      );
      return saving;
    });
    if (saved === TOO_LATE) return unsure("timeout");
    if (saved === TOO_BUSY) return { result: refuse(form, "BUSY"), isNew: false, settled: Promise.resolve() };
    if ("refusedBy" in saved) {
      return { result: refuse(form, saved.refusedBy), isNew: false, ...(saved.refusedBy === "BUSY" && { settled: Promise.resolve() }) };
    }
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
    return unsure(code ?? "unknown");
  }
}

type Saved = { result: SaveResult; isNew: boolean } | { refusedBy: RefusalRule };

/**
 * After an answer that couldn't confirm anything, once the saving has ended. A lead that was saved all the
 * same is processed, so its shopper gets the reply in time. If it took too long and wasn't saved, it was refused.
 */
async function finishUnsure(form: SentForm, { isTimeout }: { isTimeout: boolean }): Promise<void> {
  const saved = await alreadyUsed(prisma, form).catch(() => null);
  if (saved?.ok && !saved.lead.heldReason) await processLead(saved.lead.id);
  // Null: we can't tell, so it isn't called refused.
  if (saved === undefined && isTimeout) await countRefusal(form.dealer.slug, "BUSY");
}
