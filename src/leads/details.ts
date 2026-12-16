import { z } from "zod";
import type { Lead } from "@/generated/prisma/client";

// What the dealer and DealerCenter get to see of a lead. Unlike shopper.ts, this keeps what was typed.

const TradeDetails = z.object({
  year: z.number(),
  make: z.string(),
  model: z.string(),
  mileage: z.number(),
  vin: z.string().optional(),
});

/** The car of a TRADE lead as the shopper described it, or null. */
export function tradeDetails(lead: Pick<Lead, "type" | "tradeInfo">): z.infer<typeof TradeDetails> | null {
  const parsed = TradeDetails.safeParse(lead.tradeInfo);
  return lead.type === "TRADE" && parsed.success ? parsed.data : null;
}

const REMOVED = "[removed]";

/**
 * The message, without a Social Security number or date of birth someone may have typed into it: those
 * never go into an email. Null for FINANCE, where everything written belongs to the application.
 */
export function messageForDealer(lead: Pick<Lead, "type" | "message">): string | null {
  if (!lead.message || lead.type === "FINANCE") return null;
  return lead.message
    .replace(/(?<!\d)(?:\d{3}[\s./–—-]\d{2}[\s./–—-]\d{4}|\d{9})(?!\d)/g, REMOVED)
    .replace(/\b(dob|d\.o\.b\.?|date of birth)(?![a-z])[^\d\n]{0,15}\d[\d\s,./–—-]*/gi, `$1 ${REMOVED} `);
}

/** Text a person typed, as part of a single line: a line break in it could forge another line or header. */
export const oneLine = (text: string) => text.replace(/[\p{Cc}\p{Zl}\p{Zp}]+/gu, " ").trim();
