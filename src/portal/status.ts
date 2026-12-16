import type { Lead } from "@/generated/prisma/client";
import { formatDuration } from "./format";

export type StepLead = Pick<
  Lead,
  "createdAt" | "replyStatus" | "replySentAt" | "replyUnclear" | "adfStatus" | "adfUnclear" | "dealerAlertStatus" | "alertUnclear" | "heldReason"
>;

/**
 * "late": we are still trying. "failed": we gave up, and somebody has to act. "held": nothing is sent
 * until somebody looks. "none": nothing was sent, as it should be.
 */
export type StepTone = "done" | "waiting" | "late" | "failed" | "held" | "none";
/** `detail` says what `label` means and what to do. The list, with seven columns, shows `short` if there is one. */
export type StepState = { name: string; tone: StepTone; label: string; short?: string; detail: string };

const MAYBE = { label: "May not have arrived", short: "Not confirmed" };

/** A normal run is over by then. */
const NORMAL_MS = 60_000;

function replyState(lead: StepLead, isNew: boolean): Omit<StepState, "name"> {
  const maybe = "The shopper may not have received our reply.";
  if (lead.replyStatus === "SENT") {
    const label = lead.replySentAt ? formatDuration(lead.replySentAt.getTime() - lead.createdAt.getTime()) : "Sent";
    return { tone: "done", label, detail: lead.replySentAt ? `Sent in ${label}.` : "Sent." };
  }
  if (lead.replyStatus === "FAILED") {
    return lead.replyUnclear
      ? { tone: "failed", ...MAYBE, detail: `${maybe} Please email them yourself to be sure.` }
      : { tone: "failed", label: "Not sent", detail: "The shopper got no reply from us. Please email or call them yourself." };
  }
  if (isNew) return { tone: "waiting", label: "Sending", detail: "Our reply is on its way." };
  return lead.replyUnclear
    ? { tone: "late", ...MAYBE, detail: `${maybe} We are still trying.` }
    : { tone: "late", label: "Not sent yet", detail: "Our reply hasn't gone out. We are still trying, but you can email or call the shopper now." };
}

type EmailTexts = { sent: string; notSent: string; maybe: string };
function emailState(status: Lead["adfStatus"], isUnclear: boolean, isNew: boolean, texts: EmailTexts): Omit<StepState, "name"> {
  if (status === "SENT") return { tone: "done", label: "Sent", detail: texts.sent };
  if (status === "FAILED") {
    return isUnclear ? { tone: "failed", ...MAYBE, detail: texts.maybe } : { tone: "failed", label: "Not sent", detail: texts.notSent };
  }
  return isNew
    ? { tone: "waiting", label: "Sending", detail: "On its way." }
    : { tone: "late", label: "Trying again", detail: "It didn't work the first time. We are still trying." };
}

/** What happened to a lead, in the order of the table's columns. */
export function stepStates(lead: StepLead, now = new Date()): StepState[] {
  if (lead.heldReason) {
    const detail = "Nothing is sent for a held lead.";
    return [
      { name: "Reply to the shopper", tone: "held", label: "Held", detail },
      { name: "Lead to DealerCenter", tone: "none", label: "Not sent", detail },
      { name: "Alert email", tone: "none", label: "Not sent", detail },
    ];
  }
  const isNew = now.getTime() - lead.createdAt.getTime() < NORMAL_MS;
  return [
    { name: "Reply to the shopper", ...replyState(lead, isNew) },
    {
      name: "Lead to DealerCenter",
      ...emailState(lead.adfStatus, lead.adfUnclear, isNew, {
        sent: "DealerCenter's mailbox accepted it.",
        notSent: "DealerCenter didn't get this lead. Please enter it there yourself.",
        maybe: "DealerCenter may not have this lead. Check there, and enter it yourself if it isn't there.",
      }),
    },
    {
      name: "Alert email",
      ...emailState(lead.dealerAlertStatus, lead.alertUnclear, isNew, {
        sent: "Sent to the dealership's alert address.",
        notSent: "The dealership got no email about this lead. Make sure that somebody answers the shopper.",
        maybe: "The dealership may have got no email about this lead. Make sure that somebody answers the shopper.",
      }),
    },
  ];
}
