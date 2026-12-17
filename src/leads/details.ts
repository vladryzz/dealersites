import { z } from "zod";
import type { Lead } from "@/generated/prisma/client";
import { groupedSsnIn, removeAnySsn, removeBirthDates } from "./shopper";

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

const VIN = /(?<![a-z\d])([a-hj-npr-z\d]{17})(?![a-z\d])/i;
/** Nine digits in a row, with the words before them if those say it is a ZIP+4 code or a stock number. */
const NINE_DIGITS =
  /(\b(?:zip|zipcode|postal|stock|stk)(?![a-z])(?:[\s#:=.-]|\+\s?4(?!\d)|code|number|num|no|is)*)?(?<!\d)\d{9}(?!\d)/gi;

function withoutIdentityNumbers(text: string, message: string): string {
  const removed = "[number removed]";
  const withoutDates = removeBirthDates(
    text.replace(groupedSsnIn(message), removed).replace(NINE_DIGITS, (match, label?: string) => (label ? match : removed)),
  );
  // Last, or it would take a birth date and the start of the phone number after it for one.
  return removeAnySsn(withoutDates, message);
}

/**
 * The message as it may be stored and sent: without a Social Security number or date of birth that someone typed into
 * it. Read as NFKC first, so that full-width digits count as digits. If there is nothing to remove it stays exactly as typed.
 */
export function cleanMessage(typed: string): string {
  const message = typed.normalize("NFKC");
  const cleaned = message
    .split(VIN)
    // Every second part is a VIN, which must arrive as it is.
    .map((part, index) => (index % 2 ? part : withoutIdentityNumbers(part, message)))
    .join("");
  return cleaned === message ? typed : cleaned;
}

/**
 * The message for the portal, the alert and DealerCenter. It is cleaned before it is saved (submit.ts), and here once
 * more: one that was saved before that, or before a rule was added. Null for FINANCE, where everything written belongs
 * to the application.
 */
export function messageForDealer(lead: Pick<Lead, "type" | "message">): string | null {
  return lead.message && lead.type !== "FINANCE" ? cleanMessage(lead.message) : null;
}

/** Every character that can start a new line in some program: also vertical tab, form feed and U+0085. */
export const LINE_BREAK = /\r\n|[\n\r\v\f\u0085\u2028\u2029]/;

/** Characters that make the text after them run the other way, which can disguise it. */
const DIRECTION = /[\u061c\u200e\u200f\u202a-\u202e\u2066-\u2069]/g;

/** Text a person typed, as part of a single line: a line break in it could forge another line or header. */
export const oneLine = (text: string) => text.replace(DIRECTION, "").replace(/[\p{Cc}\p{Zl}\p{Zp}]+/gu, " ").trim();
