"use server";

import { createHash, randomUUID } from "node:crypto";
import { after } from "next/server";
import { prisma } from "@/db/client";
import { currentDealer } from "@/dealers";
import { Prisma } from "@/generated/prisma/client";
import { readLeadForm, VISIBLE_FIELDS, type LeadFormState } from "./form";
import { processLead } from "./process";
import { MAX_LEADS_PER_HOUR, parseLead, type LeadInput } from "./schema";

type Refused = { ok: false; errors: Record<string, string> };
type SubmitResult = { ok: true; leadId: string } | Refused;
type SavedLead = { id: string; firstName: string; email: string };
type SaveResult = { ok: true; lead: SavedLead } | Refused;

const HOUR_MS = 60 * 60 * 1000;
/** Also the answer for a key that belongs to another dealer, so it gives nothing away. */
const BAD_KEY = { idempotencyKey: "This form is out of date. Please send it again." };

/** Saves a lead for the dealer whose site this is, then processes it once the response is sent. */
export async function submitLead(input: LeadInput): Promise<SubmitResult> {
  const result = await saveLead(input);
  return result.ok ? { ok: true, leadId: result.lead.id } : result;
}

/**
 * The stored key is the form's key plus a hash of what was sent. If a lead was saved but its answer
 * got lost, the visitor sends the same form again: unchanged, it finds its own row; corrected, it is
 * a lead of its own. The column is unique, so either way each version is saved once.
 */
async function saveLead(input: LeadInput): Promise<SaveResult> {
  const dealer = await currentDealer();
  // A bot learns nothing from this answer: it looks like any accepted lead.
  if (input?.website) {
    const typed = (value: unknown) => String(value ?? "").trim();
    return {
      ok: true,
      lead: { id: randomUUID(), firstName: typed(input.firstName), email: typed(input.email).toLowerCase() },
    };
  }

  const parsed = parseLead(input);
  if ("errors" in parsed) {
    const { errors } = parsed;
    return { ok: false, errors: errors.idempotencyKey ? { ...errors, ...BAD_KEY } : errors };
  }
  const { idempotencyKey: formKey, ...lead } = parsed.lead;
  const storedKey = `${formKey}:${createHash("sha256").update(JSON.stringify(lead)).digest("hex")}`;

  /** The answer when this form was already used: by another dealer, or to send exactly this. */
  async function alreadyUsed(db: Prisma.TransactionClient): Promise<SaveResult | undefined> {
    const rows = await db.lead.findMany({
      where: { idempotencyKey: { startsWith: formKey } },
      select: { id: true, firstName: true, email: true, dealerSlug: true, idempotencyKey: true },
    });
    if (rows.some((row) => row.dealerSlug !== dealer.slug)) return { ok: false, errors: BAD_KEY };
    const same = rows.find((row) => row.idempotencyKey === storedKey);
    return same && { ok: true, lead: { id: same.id, firstName: same.firstName, email: same.email } };
  }

  try {
    const { result, isNew } = await prisma.$transaction(async (tx): Promise<{ result: SaveResult; isNew: boolean }> => {
      // One lead at a time per address, so simultaneous ones can't all pass the hourly count.
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`submit-lead:${dealer.slug}:${lead.email}`}))`;

      const earlier = await alreadyUsed(tx);
      if (earlier) return { result: earlier, isNew: false };

      const recent = await tx.lead.count({
        where: { dealerSlug: dealer.slug, email: lead.email, createdAt: { gt: new Date(Date.now() - HOUR_MS) } },
      });
      if (recent >= MAX_LEADS_PER_HOUR) {
        const form = `We already have several messages from you. Please call us at ${dealer.phone} and we can talk it through.`;
        return { result: { ok: false, errors: { form } }, isNew: false };
      }

      const vehicle =
        lead.type === "VEHICLE" && lead.vehicleId
          ? await tx.vehicle.findFirst({
              where: { id: lead.vehicleId, dealerSlug: dealer.slug },
              select: { id: true },
            })
          : null;
      const saved = await tx.lead.create({
        data: {
          dealerSlug: dealer.slug,
          type: lead.type,
          idempotencyKey: storedKey,
          firstName: lead.firstName,
          lastName: lead.lastName,
          email: lead.email,
          phone: lead.phone,
          message: lead.message,
          smsConsent: lead.smsConsent,
          vehicleId: vehicle?.id,
          tradeInfo: lead.type === "TRADE" ? lead.trade : undefined,
        },
        select: { id: true, firstName: true, email: true },
      });
      return { result: { ok: true, lead: saved }, isNew: true };
    });
    if (isNew && result.ok) after(() => processLead(result.lead.id));
    return result;
  } catch (error) {
    const code = error instanceof Prisma.PrismaClientKnownRequestError ? error.code : undefined;
    if (code === "P2002") {
      // The unique key was taken between our check and our insert: answer with the row that took it.
      const earlier = await alreadyUsed(prisma).catch(() => undefined);
      if (earlier) return earlier;
    }
    // Never log the error itself: Prisma's messages can quote what the visitor typed.
    console.error("Lead could not be saved", { dealer: dealer.slug, code: code ?? "unknown" });
    return {
      ok: false,
      errors: { form: `That did not go through. Please try again, or call us at ${dealer.phone}.` },
    };
  }
}

/** `submitLead` for an HTML form, with or without JavaScript. */
export async function submitLeadForm(_previous: LeadFormState, form: FormData): Promise<LeadFormState> {
  const { input, values } = readLeadForm(form);
  const result = await saveLead(input);
  // The stored name and address: the ones the reply will really go to.
  if (result.ok) return { status: "sent", firstName: result.lead.firstName, email: result.lead.email };
  const { idempotencyKey: badKey, ...errors } = result.errors;
  // The visitor can only fix fields they can see; any other problem is shown for the whole form.
  const hidden = Object.keys(errors).find((name) => name !== "form" && !VISIBLE_FIELDS.some((field) => field === name));
  const formError = badKey ?? errors.form ?? (hidden && BAD_KEY.idempotencyKey);
  return {
    status: "invalid",
    errors: formError ? { ...errors, form: formError } : errors,
    values,
    idempotencyKey: badKey ? randomUUID() : input.idempotencyKey,
  };
}
