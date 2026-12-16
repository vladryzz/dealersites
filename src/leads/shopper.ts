import { z } from "zod";
import type { Lead } from "@/generated/prisma/client";

// Everything here was typed by a stranger, and the reply goes to whatever address they typed. These
// functions decide what is safe to repeat in an email and what may be sent to Claude.

export const escapeRegExp = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** "evil.com", "evil . com", "www evil com", "evil dot com" */
const WEB_ADDRESS =
  /www|https?|\p{L}{2,}\.\p{L}{2,}|\.\s*(?:com|net|org|io|co|ly|gl|me|us|ru|cn|info|biz|xyz|top|app|shop|site|online|link)(?!\p{L})|(?<!\p{L})dot\s+(?:com|net|org)/iu;

/** The last name, whole and word by word, wherever it stands on its own. */
function lastNamePattern(lastName: string): RegExp | null {
  const words = [lastName.trim(), ...lastName.split(/\s+/).filter((word) => word.length > 2)].filter(Boolean);
  return words.length ? new RegExp(`(?<![\\p{L}\\p{M}])(?:${words.map(escapeRegExp).join("|")})(?![\\p{L}\\p{M}])`, "giu") : null;
}

/** The first name if it looks like one, or null. A last name typed into the same box is removed. */
export function cleanFirstName(lead: Pick<Lead, "firstName" | "lastName">): string | null {
  const typed = lead.firstName.normalize("NFKC").trim();
  const pattern = lastNamePattern(lead.lastName);
  const name = (pattern && typed.replace(pattern, "").replace(/ {2,}/g, " ").trim()) || typed;
  const looksLikeName =
    name.length <= 40 &&
    name.split(" ").length <= 4 &&
    /^\p{L}[\p{L}\p{M} '’.-]*$/u.test(name) &&
    // A period only ends an initial or a short title: "J.R.", "St. John".
    !/\p{L}{4,}\./u.test(name) &&
    !WEB_ADDRESS.test(name);
  return looksLikeName ? name : null;
}

const CAR_WORDS = /^[\p{L}\d][\p{L}\p{M}\d '’.&-]*$/u;

function cleanCarName(text: string): string | null {
  const name = text.normalize("NFKC").trim();
  const looksLikeCar =
    name.length <= 30 &&
    name.split(/\s+/).length <= 4 &&
    CAR_WORDS.test(name) &&
    name.replace(/\D/g, "").length <= 5 && // more would be a phone number
    !/(?=\S*\d)\S{11}/.test(name) && // a VIN or other code
    !WEB_ADDRESS.test(name);
  return looksLikeCar ? name : null;
}

const TradeInfo = z.object({ year: z.number().int(), make: z.string(), model: z.string(), mileage: z.number().int() });

export type TradeCar = { year: number; make: string; model: string; mileage: number };

/** The car a TRADE lead is about, or null if any of it doesn't look like a car. Never has the VIN. */
export function tradeCar(lead: Pick<Lead, "type" | "tradeInfo">): TradeCar | null {
  const parsed = TradeInfo.safeParse(lead.tradeInfo);
  if (lead.type !== "TRADE" || !parsed.success) return null;
  const { year, mileage } = parsed.data;
  const make = cleanCarName(parsed.data.make);
  const model = cleanCarName(parsed.data.model);
  return make && model ? { year, make, model, mileage } : null;
}

/**
 * The message without the contact details and identity numbers people put in one. The privacy page
 * promises that only the first name and the question itself reach Claude.
 */
export function messageForClaude(lead: Pick<Lead, "type" | "message" | "lastName">): string | null {
  // Anything written with a credit application belongs to the application.
  if (!lead.message || lead.type === "FINANCE") return null;
  const lastName = lastNamePattern(lead.lastName);
  const text = lead.message
    .normalize("NFKC")
    .replace(/\S+@\S+/g, "[email removed]")
    .replace(/(?<![a-z\d])(?=[a-z]*\d)[a-hj-npr-z\d]{17}(?![a-z\d])/gi, "[VIN removed]")
    // Nine or more digits: phone, Social Security and card numbers, however they are spaced.
    .replace(/\+?\(?\d(?:[\s().\-–—]*\d){8,}/g, "[number removed]")
    .replace(/(?<!\d)\d{3}[\s.-]\d{4}(?!\d)/g, "[number removed]");
  return lastName ? text.replace(lastName, "[last name removed]") : text;
}
