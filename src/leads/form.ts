import type { LeadInput } from "./schema";

/** What a lead form shows: nothing yet, the problems to fix, or the confirmation. */
export type LeadFormState =
  | { status: "start" }
  | {
      status: "invalid";
      /** By field name; `form` holds a problem that belongs to no field. */
      errors: Record<string, string>;
      /** What the visitor typed, so a page rendered without JavaScript can show it again. */
      values: Record<string, string>;
      /** The key to send next time. */
      idempotencyKey: string;
      /** The form's token if it is still good. One from the new page would make a quick correction look like a program's. */
      formToken?: string;
    }
  | { status: "sent"; firstName: string; email: string }
  /** Saved, but no reply will follow by itself. */
  | { status: "held"; firstName: string };

export const START: LeadFormState = { status: "start" };

/** When a form was opened, from its token. Unchecked; NaN if it can't be read. */
export const openedAt = (token: string) => parseInt(token, 36);

export const TRADE_FIELDS = ["trade.year", "trade.make", "trade.model", "trade.mileage", "trade.vin"] as const;
/** Every field a visitor can see. */
export const VISIBLE_FIELDS = ["firstName", "lastName", "email", "phone", "message", "smsConsent", ...TRADE_FIELDS] as const;

/** Reads a submitted form. A file sent in place of text counts as missing. */
export function readLeadForm(form: FormData): { input: LeadInput; values: Record<string, string> } {
  const text = (name: string) => {
    const value = form.get(name);
    return typeof value === "string" ? value : undefined;
  };
  const values: Record<string, string> = {};
  for (const name of VISIBLE_FIELDS) {
    const value = text(name);
    if (value !== undefined) values[name] = value;
  }
  // Still unchecked: submitLead parses it.
  const input = {
    type: text("type"),
    idempotencyKey: text("idempotencyKey"),
    firstName: values.firstName,
    lastName: values.lastName,
    email: values.email,
    phone: values.phone,
    message: values.message,
    smsConsent: values.smsConsent !== undefined,
    vehicleId: text("vehicleId"),
    trade: {
      year: values["trade.year"],
      make: values["trade.make"],
      model: values["trade.model"],
      mileage: values["trade.mileage"],
      vin: values["trade.vin"],
    },
    website: text("website"),
    formToken: text("formToken"),
  } as LeadInput;
  return { input, values };
}
