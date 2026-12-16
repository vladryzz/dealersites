import type { Lead } from "@/generated/prisma/client";
import { formatDuration } from "./format";

export type StepLead = Pick<Lead, "createdAt" | "replyStatus" | "replySentAt" | "replyUnclear" | "adfStatus" | "dealerAlertStatus">;

/** "late": we are still trying. "failed": we gave up, and somebody has to act. */
export type StepTone = "done" | "waiting" | "late" | "failed";
/** `label` fits in a table; `detail` says what it means and what to do. */
export type StepState = { name: string; tone: StepTone; label: string; detail: string };

/** A normal run is over by then. */
const NORMAL_MS = 60_000;

function replyState(lead: StepLead, isNew: boolean): Omit<StepState, "name"> {
  const maybe = "The shopper may have received our reply, but we couldn't confirm it.";
  if (lead.replyStatus === "SENT") {
    const label = lead.replySentAt ? formatDuration(lead.replySentAt.getTime() - lead.createdAt.getTime()) : "Sent";
    return { tone: "done", label, detail: lead.replySentAt ? `Sent in ${label}.` : "Sent." };
  }
  if (lead.replyStatus === "FAILED") {
    return lead.replyUnclear
      ? { tone: "failed", label: "Not confirmed", detail: `${maybe} Please contact them yourself.` }
      : { tone: "failed", label: "Not answered", detail: "Our reply could not be sent. Please contact the shopper yourself." };
  }
  if (isNew) return { tone: "waiting", label: "Sending", detail: "Our reply is on its way." };
  return lead.replyUnclear
    ? { tone: "late", label: "Not confirmed", detail: `${maybe} We are still trying.` }
    : { tone: "late", label: "Not answered yet", detail: "Our reply hasn't gone out. We are still trying, but you can contact the shopper now." };
}

function emailState(status: Lead["adfStatus"], isNew: boolean, texts: { sent: string; failed: string }): Omit<StepState, "name"> {
  if (status === "SENT") return { tone: "done", label: "Sent", detail: texts.sent };
  // Whether the last attempt arrived after all isn't known, so it isn't called "not sent".
  if (status === "FAILED") return { tone: "failed", label: "Not confirmed", detail: texts.failed };
  return isNew
    ? { tone: "waiting", label: "Sending", detail: "On its way." }
    : { tone: "late", label: "Trying again", detail: "It hasn't gone out yet. We are still trying." };
}

/** What happened to a lead, in the order of the table's columns. */
export function stepStates(lead: StepLead, now = new Date()): StepState[] {
  const isNew = now.getTime() - lead.createdAt.getTime() < NORMAL_MS;
  return [
    { name: "Reply to the shopper", ...replyState(lead, isNew) },
    {
      name: "Sent to DealerCenter",
      ...emailState(lead.adfStatus, isNew, {
        sent: "DealerCenter's mailbox accepted it.",
        failed: "We couldn't confirm that DealerCenter got this lead. Look there first, and add it yourself if it's missing.",
      }),
    },
    {
      name: "Alert email",
      ...emailState(lead.dealerAlertStatus, isNew, {
        sent: "Sent to the dealership's alert address.",
        failed: "We couldn't confirm that the alert email reached the dealership.",
      }),
    },
  ];
}
