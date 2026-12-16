"use server";

import { createHash, randomUUID } from "node:crypto";
import { currentDealer } from "@/dealers";
import { readLeadForm, VISIBLE_FIELDS, type LeadFormState } from "./form";
import { BAD_KEY, saveOnce, type SaveResult } from "./save";
import { parseLead, type LeadInput } from "./schema";

type SubmitResult = { ok: true; leadId: string } | { ok: false; errors: Record<string, string> };

/** Saves a lead for the dealer whose site this is, then processes it once the response is sent. */
export async function submitLead(input: LeadInput): Promise<SubmitResult> {
  const result = await saveLead(input);
  return result.ok ? { ok: true, leadId: result.lead.id } : result;
}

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
  const contentHash = createHash("sha256").update(JSON.stringify(lead)).digest("hex");
  const { result } = await saveOnce({ dealer, formKey, contentHash, email: lead.email }, async (tx) => {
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
      message: lead.message,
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
