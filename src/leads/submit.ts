"use server";

import { createHash, randomUUID } from "node:crypto";
import { currentDealer } from "@/dealers";
import { visitorKey } from "@/visitor/key";
import { botSuspicion, tokenToKeep } from "./bot-check";
import { cleanMessage } from "./details";
import { readLeadForm, VISIBLE_FIELDS, type LeadFormState } from "./form";
import { BAD_KEY, saveOnce, type SaveResult, type SentForm } from "./save";
import { parseLead, type LeadInput } from "./schema";

type SubmitResult = { ok: true; leadId: string; held: boolean } | { ok: false; errors: Record<string, string> };

/**
 * Saves a lead for the dealer whose site this is, then processes it once the response is sent. A `held`
 * one is only saved: nobody gets an email.
 */
export async function submitLead(input: LeadInput): Promise<SubmitResult> {
  const result = await saveLead(input);
  return result.ok ? { ok: true, leadId: result.lead.id, held: result.lead.heldReason !== null } : result;
}

async function saveLead(input: LeadInput): Promise<SaveResult> {
  const sentAt = new Date();
  const dealer = await currentDealer();
  // Nobody can agree to texts that the dealer doesn't send, whatever an old or changed page says.
  const parsed = parseLead({ ...input, smsConsent: dealer.smsEnabled && input?.smsConsent });
  if ("errors" in parsed) {
    const { errors } = parsed;
    return { ok: false, errors: errors.idempotencyKey ? { ...errors, ...BAD_KEY } : errors };
  }
  const { idempotencyKey: formKey, ...lead } = parsed.lead;
  const contentHash = createHash("sha256").update(JSON.stringify(lead)).digest("hex");
  const form: SentForm = {
    dealer,
    sentAt,
    formKey,
    contentHash,
    email: lead.email,
    suspicion: botSuspicion({ website: input.website, token: input.formToken }, dealer.slug),
    visitorKey: await visitorKey(dealer.slug),
  };
  const { result } = await saveOnce(form, async (tx) => {
    const vehicle =
      lead.type === "VEHICLE" && lead.vehicleId
        ? await tx.vehicle.findFirst({
            where: { id: lead.vehicleId, dealerSlug: dealer.slug },
            select: { id: true },
          })
        : null;
    return {
      type: lead.type,
      firstName: lead.firstName,
      lastName: lead.lastName,
      phone: lead.phone,
      // Only now: the hash above is of what was typed, so that a resend is still the same form.
      message: lead.message && cleanMessage(lead.message),
      smsConsent: lead.smsConsent,
      vehicleId: vehicle?.id,
      tradeInfo: lead.type === "TRADE" ? lead.trade : undefined,
    };
  });
  return result;
}

/** `submitLead` for an HTML form, with or without JavaScript. */
export async function submitLeadForm(_previous: LeadFormState, form: FormData): Promise<LeadFormState> {
  const { input, values } = readLeadForm(form);
  const result = await saveLead(input);
  // The stored name and address: the ones the reply will really go to.
  if (result.ok) {
    const { firstName, email, heldReason } = result.lead;
    return heldReason ? { status: "held", firstName } : { status: "sent", firstName, email };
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
    formToken: tokenToKeep(input.formToken, (await currentDealer()).slug),
  };
}
