import { prisma } from "@/db/client";
import { getDealer, type DealerConfig } from "@/dealers";
import type { Lead, Prisma, Vehicle } from "@/generated/prisma/client";
import { similarVehicles } from "@/inventory/query";
import { buildAdf } from "./adf";
import { buildAlert } from "./alert";
import type { ClaudeLike } from "./claude";
import { STEP_FIELDS } from "./delivery";
import { oneLine } from "./details";
import { alertAddresses, dealerAddress, EMAIL_TIMEOUT_MS, EmailFailure, fromAddress, isEmailAddress, sendEmail, type EmailMessage } from "./email";
import { templateReply, writeReply, type ReplyContext, type WrittenReply } from "./reply";

/** The wait after each failed attempt. One more attempt follows the last wait, and then we give up. */
export const RETRY_DELAYS_MINUTES = [1, 2, 5, 15, 60];
export const MAX_ATTEMPTS = RETRY_DELAYS_MINUTES.length + 1;

/**
 * How long a run has a lead to itself. The longest run takes about 46 seconds (up to 30 since the form
 * was sent for the reply to go out, then 8 each for the ADF and the alert), and the host stops the first
 * run after 60 (`maxDuration` in the site's layout).
 */
export const LEASE_MS = 90_000;

/** Every shopper is promised a reply this soon after sending the form. */
const REPLY_DEADLINE_MS = 30_000;
/** For our own work between writing the reply and sending it. */
const MARGIN_MS = 1_000;
/** Before an email is repeated that the provider refused because of too many requests. */
const BUSY_WAIT_MS = 1_000;

/** A held lead is never worked on, whatever else its row says. */
export const NOT_HELD = { heldReason: null };

type Deps = { claude?: ClaudeLike };
type Run = {
  /** Kept up to date with what this run has done. */
  lead: Lead;
  vehicle: Vehicle | null;
  dealer: DealerConfig;
  claude?: ClaudeLike;
};

/** Another run has taken the lead over, so this one must stop. */
class LeaseLost extends Error {}

/** In the order they run. */
export const STEPS = [
  { name: "reply", ...STEP_FIELDS.reply, send: sendReply },
  { name: "adf", ...STEP_FIELDS.adf, send: sendAdf },
  { name: "alert", ...STEP_FIELDS.alert, send: sendAlert },
] as const;

/**
 * Processes a saved lead: replies to the shopper, sends the lead to DealerCenter and alerts the
 * dealer. Does nothing if the lead is held, isn't due, is finished or is being processed elsewhere. Never
 * throws: what could not be sent stays due, and the cron job calls this again later.
 */
export async function processLead(leadId: string, deps: Deps = {}): Promise<void> {
  try {
    const claimed = await claim(leadId);
    if (claimed) await runSteps(claimed, deps);
  } catch (error) {
    // Either way the lead is safe: the other run finishes it, or the lease passes and it is due again.
    if (error instanceof LeaseLost) console.info("Lead taken over by another run", { lead: leadId });
    else console.error("Lead run stopped", { lead: leadId, code: (error as { code?: string })?.code ?? "unexpected" });
  }
}

/** Takes the lead for LEASE_MS in one atomic update, so of several runs only one gets it. */
async function claim(id: string) {
  const now = new Date();
  const { count } = await prisma.lead.updateMany({
    where: { id, ...NOT_HELD, nextAttemptAt: { lte: now }, attempts: { lt: MAX_ATTEMPTS } },
    data: { nextAttemptAt: new Date(now.getTime() + LEASE_MS), attempts: { increment: 1 } },
  });
  return count === 1 ? prisma.lead.findUnique({ where: { id }, include: { vehicle: true } }) : null;
}

async function runSteps({ vehicle, ...lead }: Lead & { vehicle: Vehicle | null }, { claude }: Deps): Promise<void> {
  let dealer: DealerConfig;
  try {
    dealer = getDealer(lead.dealerSlug);
  } catch {
    return finish(lead, ["run:unknown_dealer"]);
  }
  const run: Run = { lead, vehicle, dealer, claude };
  const problems: string[] = [];
  for (const step of STEPS) {
    if (lead[step.status] === "SENT") continue;
    try {
      await step.send(run);
    } catch (error) {
      if (error instanceof LeaseLost) throw error;
      // Only codes: any other error's message could hold personal details.
      problems.push(`${step.name}:${error instanceof EmailFailure ? error.reason : "unexpected"}`);
    }
  }
  await finish(lead, problems);
}

/** Saves something before it is used. Fails if this run no longer holds the lead. */
async function save(lead: Lead, data: Partial<Lead>): Promise<void> {
  const { count } = await prisma.lead.updateMany({
    where: { id: lead.id, nextAttemptAt: lead.nextAttemptAt },
    data: data as Prisma.LeadUpdateManyMutationInput,
  });
  if (count === 0) throw new LeaseLost();
  Object.assign(lead, data);
}

/** Notes that an email was accepted. True whoever holds the lead now, so it needs no lease. */
async function markSent(lead: Lead, data: Partial<Lead>): Promise<void> {
  Object.assign(lead, data);
  // If this write fails, `finish` writes the same again. If that fails too, the next run repeats the
  // email with the same key, and the provider doesn't send it twice.
  await prisma.lead
    .updateMany({ where: { id: lead.id }, data: data as Prisma.LeadUpdateManyMutationInput })
    .catch(() => {});
}

/** Closes the run: the lead is done, due again later, or given up. */
async function finish(lead: Lead, problems: string[]): Promise<void> {
  const unsent = STEPS.filter((step) => lead[step.status] !== "SENT");
  const givenUp = unsent.length > 0 && lead.attempts >= MAX_ATTEMPTS;
  const waits = unsent.length > 0 && !givenUp;
  const statuses = Object.fromEntries(
    STEPS.flatMap((step) => [
      [step.status, lead[step.status] !== "SENT" && givenUp ? "FAILED" : lead[step.status]],
      [step.emailId, lead[step.emailId]],
      [step.sentAt, lead[step.sentAt]],
      ...(lead[step.status] !== "SENT" && givenUp ? [[step.failedAt, new Date()]] : []),
    ]),
  );
  await save(lead, {
    ...statuses,
    lastError: problems.join(", ") || null,
    // Their texts are kept only while those emails may have arrived.
    ...(givenUp && {
      adfUnclear: lead.adfStatus !== "SENT" && lead.adfText !== null,
      alertUnclear: lead.dealerAlertStatus !== "SENT" && lead.alertText !== null,
    }),
    ...(!waits && { adfText: null, alertSubject: null, alertText: null }),
    nextAttemptAt: waits ? new Date(Date.now() + RETRY_DELAYS_MINUTES[lead.attempts - 1] * 60_000) : null,
  });
  if (givenUp) console.error("Lead given up after the last attempt", { lead: lead.id, unsent: unsent.map((s) => s.name) });
  else if (waits) console.warn("Lead steps to retry", { lead: lead.id, attempt: lead.attempts, problems });
}

/**
 * Whether an email may be out although sending it failed. Its key is good for one text only, so from
 * then on the stored text has to be repeated word for word, whatever later attempts say. An email that
 * certainly never went out is written anew next time, so that it tells what is true by then.
 */
const mayHaveGone = (error: unknown) => !(error instanceof EmailFailure) || error.mayHaveGone;

const keyFor = (lead: Lead, step: (typeof STEPS)[number]["name"]) => `lead/${lead.id}/${step}`;

async function composeReply({ lead, vehicle: asked, dealer, claude }: Run): Promise<WrittenReply> {
  // The answer to a credit application says only that it came in, so it needs no car.
  const vehicle = lead.type === "FINANCE" ? null : asked;
  const context: ReplyContext = { dealer, lead, vehicle, similar: vehicle ? await similarVehicles(vehicle) : [] };
  if (process.env.AI_REPLIES === "off") return { ...templateReply(context), source: "TEMPLATE", reason: "off" };
  // So that the email can still go out in time. Once it is too late for that, a good reply matters more.
  const inTime = lead.createdAt.getTime() + REPLY_DEADLINE_MS;
  const until = Date.now() < inTime ? inTime - EMAIL_TIMEOUT_MS - MARGIN_MS : undefined;
  return writeReply(context, { client: claude, until });
}

const wait = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

async function sendReply(run: Run): Promise<void> {
  const { lead, dealer } = run;
  // Only a reply that may be out already is repeated. Any other would tell what was true back then.
  if (!lead.replyUnclear || lead.replyText === null || lead.replySubject === null) {
    const { subject, text, source, reason } = await composeReply(run);
    await save(lead, { replySubject: oneLine(subject), replyText: text, replySource: source, replyReason: reason ?? null });
  }
  // A reply without a reply-to address is better than none. The alert step reports the bad address.
  const replyTo = dealerAddress(dealer.notifyEmails[0]);
  const message: EmailMessage = {
    from: fromAddress(dealer),
    to: [lead.email],
    ...(isEmailAddress(replyTo) && { replyTo }),
    subject: lead.replySubject!,
    text: lead.replyText!,
    idempotencyKey: keyFor(lead, "reply"),
  };
  // Noted as unclear before sending, so that it also is if this run dies halfway.
  let unclear = lead.replyUnclear;
  if (!unclear) await save(lead, { replyUnclear: true });
  const send = (): Promise<{ id: string }> =>
    sendEmail(message).catch((error) => {
      unclear ||= mayHaveGone(error);
      throw error;
    });
  let replyEmailId: string;
  try {
    ({ id: replyEmailId } = await send().catch(async (error) => {
      const pause = error instanceof EmailFailure && error.isBusy ? BUSY_WAIT_MS : 0;
      const endsInTime = Date.now() - lead.createdAt.getTime() + pause + EMAIL_TIMEOUT_MS <= REPLY_DEADLINE_MS;
      if (!(error instanceof EmailFailure && error.retryNow && endsInTime)) throw error;
      if (pause > 0) await wait(pause);
      return send();
    }));
  } catch (error) {
    // It certainly never went out. By the next attempt the car may be sold or have another price.
    if (!unclear) await save(lead, { replyUnclear: false, replySubject: null, replyText: null, replySource: null, replyReason: null });
    throw error;
  }
  await markSent(lead, { replyStatus: "SENT", replySentAt: new Date(), replyUnclear: false, replyEmailId });
}

async function sendAdf({ lead, vehicle, dealer }: Run): Promise<void> {
  const isRepeat = lead.adfText !== null;
  const text = lead.adfText ?? buildAdf(lead, vehicle, dealer);
  await save(lead, { adfText: text });
  let adfEmailId: string;
  try {
    ({ id: adfEmailId } = await sendEmail({
      from: fromAddress(dealer),
      to: [dealer.dealercenter.leadEmail],
      subject: oneLine(`Website lead for ${dealer.name}`),
      text,
      idempotencyKey: keyFor(lead, "adf"),
    }));
  } catch (error) {
    if (!isRepeat && !mayHaveGone(error)) await save(lead, { adfText: null });
    throw error;
  }
  await markSent(lead, { adfStatus: "SENT", adfSentAt: new Date(), adfText: null, adfEmailId });
}

async function sendAlert({ lead, vehicle, dealer }: Run): Promise<void> {
  const earlier = lead.alertSubject !== null && lead.alertText !== null && { subject: lead.alertSubject, text: lead.alertText };
  const { subject, text } = earlier || buildAlert({ lead, vehicle, dealer, willRetry: lead.attempts < MAX_ATTEMPTS });
  await save(lead, { alertSubject: subject, alertText: text });

  let alertEmailId: string;
  try {
    ({ id: alertEmailId } = await sendEmail({
      from: fromAddress(dealer),
      to: alertAddresses(dealer),
      replyTo: lead.email,
      subject,
      text,
      idempotencyKey: keyFor(lead, "alert"),
    }));
  } catch (error) {
    if (!earlier && !mayHaveGone(error)) await save(lead, { alertSubject: null, alertText: null });
    throw error;
  }
  await markSent(lead, { dealerAlertStatus: "SENT", alertSentAt: new Date(), alertSubject: null, alertText: null, alertEmailId });
}
