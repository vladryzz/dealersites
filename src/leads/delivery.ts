import type { Lead } from "@/generated/prisma/client";

/** The three emails of a lead, and where its row says how each went. */
export const STEP_FIELDS = {
  reply: { status: "replyStatus", problem: "replyProblem", emailId: "replyEmailId" },
  adf: { status: "adfStatus", problem: "adfProblem", emailId: "adfEmailId" },
  alert: { status: "dealerAlertStatus", problem: "alertProblem", emailId: "alertEmailId" },
} as const;
export type StepName = keyof typeof STEP_FIELDS;
const NAMES = Object.keys(STEP_FIELDS) as StepName[];

type Outcome = Pick<Lead, (typeof STEP_FIELDS)[StepName]["status" | "problem"]>;

/** The emails that were given up, came back or were marked as spam. The one meaning of "failed step". */
export const failedSteps = (lead: Outcome): StepName[] =>
  NAMES.filter((name) => lead[STEP_FIELDS[name].status] === "FAILED" || lead[STEP_FIELDS[name].problem] !== null);
