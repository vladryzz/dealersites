import type { HoldReason } from "@/generated/prisma/client";
import { LEAD_LIMITS } from "@/leads/limits";

const { email, visitor, dealerHour, dealerDay } = LEAD_LIMITS;

/** Why a lead is held, for somebody who sells cars. */
export const HOLD_REASONS: Record<HoldReason, string> = {
  SAME_EMAIL: `This email address sent more than ${email.heldFrom - 1} leads within an hour.`,
  SAME_VISITOR: `More than ${visitor.heldFrom - 1} leads came from the same internet connection within an hour.`,
  DEALER_HOUR: `Your website got more than ${dealerHour.heldFrom - 1} leads within an hour, so this one may be spam.`,
  DEALER_DAY: `Your website got more than ${dealerDay.heldFrom - 1} leads within 24 hours, so this one may be spam.`,
  HIDDEN_FIELD: "A part of the form that people can't see was filled in. Spam programs do that.",
  NO_TOKEN: "We couldn't tell that the form was opened on your website. Spam programs often skip that.",
  TOO_FAST: "The form was sent less than 2 seconds after it was opened. People need longer.",
  TOO_OLD: "The form was sent more than a day after it was opened.",
};
