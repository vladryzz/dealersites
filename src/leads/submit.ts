"use server";

import { randomUUID } from "node:crypto";
import { after } from "next/server";
import { prisma } from "@/db/client";
import { currentDealer } from "@/dealers";
import { Prisma } from "@/generated/prisma/client";
import { readLeadForm, VISIBLE_FIELDS, type LeadFormState } from "./form";
import { processLead } from "./process";
import { fieldErrors, LeadSchema, MAX_LEADS_PER_HOUR, type LeadInput } from "./schema";

type SubmitResult = { ok: true; leadId: string } | { ok: false; errors: Record<string, string> };

const HOUR_MS = 60 * 60 * 1000;
/** Also the answer for a key that belongs to another dealer, so it gives nothing away. */
const BAD_KEY = { idempotencyKey: "This form is out of date. Please send it again." };

/** Saves a lead for the dealer whose site this is, then processes it once the response is sent. */
export async function submitLead(input: LeadInput): Promise<SubmitResult> {
  const dealer = await currentDealer();
  // A bot learns nothing from this answer: it looks like any accepted lead.
  if (input?.website) return { ok: true, leadId: randomUUID() };

  const parsed = LeadSchema.safeParse(input);
  if (!parsed.success) {
    const errors = fieldErrors(parsed.error);
    return { ok: false, errors: errors.idempotencyKey ? { ...errors, ...BAD_KEY } : errors };
  }
  const lead = parsed.data;
  const { idempotencyKey, email } = lead;
  const findByKey = (db: Prisma.TransactionClient) =>
    db.lead.findUnique({ where: { idempotencyKey }, select: { id: true, dealerSlug: true } });
  const alreadySaved = (saved: { id: string; dealerSlug: string }): SubmitResult =>
    saved.dealerSlug === dealer.slug ? { ok: true, leadId: saved.id } : { ok: false, errors: BAD_KEY };

  try {
    const { result, isNew } = await prisma.$transaction(async (tx) => {
      // One lead at a time per address, so simultaneous ones can't all pass the hourly count.
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`submit-lead:${dealer.slug}:${email}`}))`;

      const saved = await findByKey(tx);
      if (saved) return { result: alreadySaved(saved), isNew: false };

      const recent = await tx.lead.count({
        where: { dealerSlug: dealer.slug, email, createdAt: { gt: new Date(Date.now() - HOUR_MS) } },
      });
      if (recent >= MAX_LEADS_PER_HOUR) {
        const form = `We already have several messages from you. Please call us at ${dealer.phone} and we can talk it through.`;
        return { result: { ok: false, errors: { form } } satisfies SubmitResult, isNew: false };
      }

      const vehicle =
        lead.type === "VEHICLE" && lead.vehicleId
          ? await tx.vehicle.findFirst({
              where: { id: lead.vehicleId, dealerSlug: dealer.slug },
              select: { id: true },
            })
          : null;
      const { id } = await tx.lead.create({
        data: {
          dealerSlug: dealer.slug,
          type: lead.type,
          idempotencyKey,
          firstName: lead.firstName,
          lastName: lead.lastName,
          email,
          phone: lead.phone,
          message: lead.message,
          // Consent to texts means nothing without a number to text.
          smsConsent: lead.smsConsent && lead.phone !== undefined,
          vehicleId: vehicle?.id,
          tradeInfo: lead.type === "TRADE" ? lead.trade : undefined,
        },
        select: { id: true },
      });
      return { result: { ok: true, leadId: id } satisfies SubmitResult, isNew: true };
    });
    if (isNew && result.ok) after(() => processLead(result.leadId));
    return result;
  } catch (error) {
    const code = error instanceof Prisma.PrismaClientKnownRequestError ? error.code : undefined;
    if (code === "P2002") {
      // The same key was saved a moment ago under another address, which the lock doesn't cover.
      const saved = await findByKey(prisma).catch(() => null);
      if (saved) return alreadySaved(saved);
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
  const result = await submitLead(input);
  if (result.ok) {
    return { status: "sent", firstName: values.firstName?.trim() ?? "", email: values.email?.trim() ?? "" };
  }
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
