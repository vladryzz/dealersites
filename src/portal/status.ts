import type { DeliveryProblem, Lead } from "@/generated/prisma/client";
import { formatDuration } from "./format";

export type StepLead = Pick<
  Lead,
  | "createdAt" | "replyStatus" | "replySentAt" | "replyUnclear" | "adfStatus" | "adfUnclear" | "dealerAlertStatus" | "alertUnclear"
  | "replyProblem" | "adfProblem" | "alertProblem" | "heldReason"
> &
  Partial<Pick<Lead, "phone" | "replySource">>;

/**
 * "late": we are still trying. "failed": we gave up or the email came back, and somebody has to act. "held": nothing is sent
 * until somebody looks. "none": nothing was sent, as it should be.
 */
export type StepTone = "done" | "waiting" | "late" | "failed" | "held" | "none";
/** `detail` says what `label` means and what to do. The list, with seven columns, shows `short` if there is one. */
export type StepState = { name: string; tone: StepTone; label: string; short?: string; detail: string };

const MAYBE = { label: "May not have arrived", short: "Check this" };

/** A normal run is over by then. */
const NORMAL_MS = 60_000;

const BACK = { tone: "failed", label: "Didn't arrive" } as const;
const SPAM = { tone: "failed", label: "Marked as spam" } as const;

/** After these the email provider blocks the address, and only the owner can lift that. */
const BLOCKS: (DeliveryProblem | null)[] = ["BOUNCED", "SUPPRESSED", "COMPLAINED"];
const TELL_US = " Then tell the company that runs this website: until it unblocks the address, no alert gets there.";

/** A reply that was sent, but then the email provider reported a problem with it. */
function replyProblemState(problem: DeliveryProblem, phone: string | null | undefined): Omit<StepState, "name"> {
  if (problem === "COMPLAINED") {
    return { ...SPAM, detail: `The shopper got our reply and marked it as spam. Please don't email them again.${phone ? " You can still call them." : ""}` };
  }
  if (problem === "FAILED") {
    return { ...BACK, detail: `Our reply couldn't be sent, so the shopper hasn't heard from us. Please email${phone ? " or call" : ""} them yourself.` };
  }
  const todo = phone
    ? "Please call them instead."
    : "They gave no phone number. If you see a typing mistake in the address, write to the right one.";
  if (problem === "BOUNCED_OTHER") {
    const now = phone ? "Please call them instead." : "They gave no phone number. Please write to them yourself: by now it may arrive.";
    return { ...BACK, detail: `Our reply came back: their mailbox didn't take it, maybe only for now. ${now}` };
  }
  return { ...BACK, detail: `Our reply came back: their email address doesn't work, or their mailbox refused it. ${todo}` };
}

function replyState(lead: StepLead, isNew: boolean): Omit<StepState, "name"> {
  if (lead.replyProblem) return replyProblemState(lead.replyProblem, lead.phone);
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

/** What happened to a lead, in the order of the table's columns. `alertAddresses`: how many the alert goes to. */
export function stepStates(lead: StepLead, now = new Date(), alertAddresses = 1): StepState[] {
  if (lead.heldReason) {
    const detail = "Nothing is sent for a held lead.";
    return [
      { name: "Reply to the shopper", tone: "held", label: "Held", detail },
      { name: "Lead to DealerCenter", tone: "none", label: "Not sent", detail },
      { name: "Alert email", tone: "none", label: "Not sent", detail },
    ];
  }
  const atLeastOne = (preposition: string) => (alertAddresses > 1 ? ` ${preposition} at least one address` : "");
  const tellUs = BLOCKS.includes(lead.alertProblem) ? TELL_US : "";
  const isNew = now.getTime() - lead.createdAt.getTime() < NORMAL_MS;
  return [
    { name: "Reply to the shopper", ...replyState(lead, isNew) },
    {
      name: "Lead to DealerCenter",
      ...emailState({ status: lead.adfStatus, isUnclear: lead.adfUnclear, problem: lead.adfProblem }, isNew, {
        sent: "DealerCenter's mailbox accepted it.",
        notSent: "DealerCenter didn't get this lead. Please enter it there yourself.",
        maybe: "DealerCenter may not have this lead. Check there, and enter it yourself if it isn't there.",
        back: "Our email to DealerCenter came back, so this lead isn't there. Please enter it there yourself.",
        spam: "DealerCenter's mailbox marked this lead as spam. Check there, and enter it yourself if it isn't there.",
      }),
    },
    {
      name: "Alert email",
      ...emailState({ status: lead.dealerAlertStatus, isUnclear: lead.alertUnclear, problem: lead.alertProblem }, isNew, {
        sent: "Sent to the dealership's alert address.",
        notSent: "The dealership got no email about this lead. Make sure that somebody answers the shopper.",
        maybe: "The dealership may have got no email about this lead. Make sure that somebody answers the shopper.",
        back: `The email about this lead came back${atLeastOne("from")}. Make sure that somebody answers the shopper, and that the alert address is right.${tellUs}`,
        spam: `The email about this lead was marked as spam${atLeastOne("at")}. Look in the spam folder, and mark our emails as not spam.${tellUs}`,
      }),
    },
  ];
}
