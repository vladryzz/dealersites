import type { DeliveryProblem, Lead } from "@/generated/prisma/client";

export type StepLead = Pick<Lead, "createdAt" | "adfStatus" | "adfUnclear" | "adfProblem" | "heldReason">;

/**
 * "late": we are still trying. "failed": we gave up or the email came back, and somebody has to act. "held": nothing is sent
 * until somebody looks. "none": there was nothing to do.
 */
export type StepTone = "done" | "waiting" | "late" | "failed" | "held" | "none";
/** `detail` says what `label` means and what to do. The list of leads shows `short` if there is one. */
export type StepState = { name: string; tone: StepTone; label: string; short?: string; detail: string };

const MAYBE = { label: "May not have arrived", short: "Check this" };

/** A normal run is over by then. */
const NORMAL_MS = 60_000;

const BACK = { tone: "failed", label: "Didn't arrive" } as const;
const SPAM = { tone: "failed", label: "Marked as spam" } as const;

type EmailTexts = { sent: string; notSent: string; maybe: string; back: string; spam: string };
type EmailOutcome = { status: Lead["adfStatus"]; isUnclear: boolean; problem: DeliveryProblem | null };
function emailState({ status, isUnclear, problem }: EmailOutcome, isNew: boolean, texts: EmailTexts): Omit<StepState, "name"> {
  if (problem) return problem === "COMPLAINED" ? { ...SPAM, detail: texts.spam } : { ...BACK, detail: texts.back };
  if (status === "SENT") return { tone: "done", label: "Sent", detail: texts.sent };
  if (status === "FAILED") {
    return isUnclear ? { tone: "failed", ...MAYBE, detail: texts.maybe } : { tone: "failed", label: "Not sent", detail: texts.notSent };
  }
  return isNew
    ? { tone: "waiting", label: "Sending", detail: "On its way." }
    : { tone: "late", label: "Trying again", detail: "It didn't work the first time. We are still trying." };
}

const TO_DEALERCENTER = "Lead to DealerCenter";

/** What happened to a lead. */
export function stepStates(lead: StepLead, now = new Date()): StepState[] {
  if (lead.heldReason) return [{ name: TO_DEALERCENTER, tone: "held", label: "Held", detail: "Nothing is sent for a held lead." }];
  const isNew = now.getTime() - lead.createdAt.getTime() < NORMAL_MS;
  const outcome = { status: lead.adfStatus, isUnclear: lead.adfUnclear, problem: lead.adfProblem };
  return [
    {
      name: TO_DEALERCENTER,
      ...emailState(outcome, isNew, {
        sent: "DealerCenter's mailbox accepted it.",
        notSent: "DealerCenter didn't get this lead. Please enter it there yourself.",
        maybe: "DealerCenter may not have this lead. Check there, and enter it yourself if it isn't there.",
        back: "Our email to DealerCenter came back, so this lead isn't there. Please enter it there yourself.",
        spam: "DealerCenter's mailbox marked this lead as spam. Check there, and enter it yourself if it isn't there.",
      }),
    },
  ];
}
