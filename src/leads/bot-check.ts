import { createHmac, timingSafeEqual } from "node:crypto";
import { hasSecret, secretFor } from "@/auth/secret";
import type { HoldReason } from "@/generated/prisma/client";
import { openedAt } from "./form";
import { FORM_OPEN_MS } from "./limits";

// What tells a program from a person, without an outside service. A suspicion only holds a lead: some
// browsers and people are odd too.

/**
 * Says when a form was opened and on whose site, signed. Empty if the secret is missing: the form must
 * still work then.
 */
export function formToken(dealerSlug: string, now = Date.now()): string {
  return hasSecret() ? signed(dealerSlug, now.toString(36)) : "";
}

const signed = (dealerSlug: string, time: string) =>
  `${time}.${createHmac("sha256", secretFor("form-token")).update(`${dealerSlug}:${time}`).digest("base64url")}`;

/** The first thing about a form that people don't do, or null. Both values are whatever was sent. */
export function botSuspicion({ website, token }: { website: unknown; token: unknown }, dealerSlug: string, now = Date.now()): HoldReason | null {
  if (website !== undefined && website !== null && website !== "") return "HIDDEN_FIELD";
  if (!hasSecret()) {
    // Our mistake, not the visitor's. Holding every lead for it would leave them all unanswered.
    console.error("Forms are not checked", { code: "session_secret" });
    return null;
  }
  if (typeof token !== "string" || !isEqual(token, signed(dealerSlug, token.split(".")[0]))) return "NO_TOKEN";
  const age = now - openedAt(token);
  if (age < FORM_OPEN_MS.min) return "TOO_FAST";
  return age > FORM_OPEN_MS.max ? "TOO_OLD" : null;
}

/** A form's token for as long as it can be sent again, or undefined. */
export function tokenToKeep(token: unknown, dealerSlug: string): string | undefined {
  if (typeof token !== "string" || token === "") return undefined;
  const suspicion = botSuspicion({ website: "", token }, dealerSlug);
  return suspicion === null || suspicion === "TOO_FAST" ? token : undefined;
}

function isEqual(a: string, b: string): boolean {
  const [left, right] = [Buffer.from(a), Buffer.from(b)];
  return left.length === right.length && timingSafeEqual(left, right);
}
