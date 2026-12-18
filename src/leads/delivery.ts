import type { Lead } from "@/generated/prisma/client";

/**
 * What is sent for a lead, and where its row says how it went: one email, to DealerCenter, which answers the shopper
 * and tells the dealer's people. The row's columns for a reply and an alert are from before that and stay unused.
 */
export const STEP_FIELDS = {
  adf: { status: "adfStatus", problem: "adfProblem", emailId: "adfEmailId", sentAt: "adfSentAt", failedAt: "adfFailedAt" },
} as const;
export type StepName = keyof typeof STEP_FIELDS;
export const STEP_NAMES = Object.keys(STEP_FIELDS) as StepName[];

type Outcome = Pick<Lead, (typeof STEP_FIELDS)[StepName]["status" | "problem"]>;

/** The emails that were given up, came back or were marked as spam. The one meaning of "failed step". */
export const failedSteps = (lead: Outcome): StepName[] =>
  STEP_NAMES.filter((name) => lead[STEP_FIELDS[name].status] === "FAILED" || lead[STEP_FIELDS[name].problem] !== null);
