import { prisma } from "@/db/client";
import { allDealers, type DealerConfig } from "@/dealers";
import { tryReadStates } from "@/dealers/website-state";
import type { WebsiteState } from "@/generated/prisma/client";
import { failedSteps } from "@/leads/delivery";
import { attentionOf } from "@/watch/attention";
import { jobStates, type JobState } from "@/watch/jobs";
import { dealerTroubles, templateNote } from "@/watch/troubles";
import { undelivered } from "@/watch/undelivered";
import type { StepLead } from "./status";

/** Every shopper is promised a reply this soon. */
const PROMISE_MS = 30_000;
export const FIGURE_DAYS = 30;
const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * The figures of some leads. Null means that there is nothing to count. A lead without a reply is late
 * once its 30 seconds are over, or an outage would look like a good result. Held leads are counted, but
 * nothing is to be sent for them, so they say nothing about how well that works. A reply that came back
 * answered nobody, however soon it went out. One marked as spam did arrive.
 */
export function leadFigures(all: StepLead[], now: Date) {
  const leads = all.filter(({ heldReason }) => heldReason === null);
  const answered = leads.filter(({ replySentAt, replyProblem }) => replySentAt && (!replyProblem || replyProblem === "COMPLAINED"));
  const replyTimes = answered.map(({ createdAt, replySentAt }) => replySentAt!.getTime() - createdAt.getTime());
  replyTimes.sort((a, b) => a - b);
  const middle = replyTimes.length / 2;
  const median = (replyTimes[Math.ceil(middle) - 1] + replyTimes[Math.floor(middle)]) / 2;

  const inTime = replyTimes.filter((ms) => ms <= PROMISE_MS).length;
  const written = leads.filter(({ replySentAt, replySource }) => replySentAt && replySource);
  const byClaude = written.filter(({ replySource }) => replySource === "AI").length;
  const decided = leads.filter((lead) => lead.replySentAt || now.getTime() - lead.createdAt.getTime() > PROMISE_MS).length;
  return {
    leads: all.length,
    heldLeads: all.length - leads.length,
    medianReplyMs: replyTimes.length > 0 ? median : null,
    // Rounded down, so that 100 means all of them.
    withinPercent: decided > 0 ? Math.floor((inTime / decided) * 100) : null,
    /** The others are the dealer's template. */
    claudePercent: written.length > 0 ? Math.floor((byClaude / written.length) * 100) : null,
    failedSteps: leads.flatMap(failedSteps).length,
  };
}

/** `websiteState` is null if it can't be read now. */
async function overviewOf(dealer: DealerConfig, websiteState: WebsiteState | null, importJob: JobState["state"], now: Date) {
  const leads = await prisma.lead.findMany({
    where: { dealerSlug: dealer.slug, createdAt: { gt: new Date(now.getTime() - FIGURE_DAYS * DAY_MS) } },
    select: {
      createdAt: true, replyStatus: true, replySentAt: true, replyUnclear: true, adfStatus: true, adfUnclear: true, dealerAlertStatus: true,
      alertUnclear: true, replyProblem: true, adfProblem: true, alertProblem: true, heldReason: true, replySource: true,
    },
  });
  const attention = await attentionOf(dealer, now);
  const noticeProblem = await undelivered({ dealerSlug: dealer.slug }, now);
  return {
    dealer,
    ...leadFigures(leads, now),
    ...attention,
    noticeProblem,
    websiteState,
    templateNote: templateNote(attention),
    /** The owner gets an email about the troubles. Held leads are the dealer's to look at, and emails about our emails could go on forever. */
    needsAttention: attention.newHeldLeads > 0 || noticeProblem !== null || dealerTroubles(dealer, attention, importJob, now).length > 0,
  };
}

export type DealerOverview = Awaited<ReturnType<typeof overviewOf>>;

/** For the owner only: every dealer with the figures of the last FIGURE_DAYS days. */
export async function dealerOverview(now = new Date(), jobs?: JobState[]): Promise<DealerOverview[]> {
  const importJob = (jobs ?? (await jobStates(now))).find(({ name }) => name === "import-inventory")!.state;
  const overviews: DealerOverview[] = [];
  const states = await tryReadStates();
  for (const dealer of allDealers()) overviews.push(await overviewOf(dealer, states && (states.get(dealer.slug) ?? "ACTIVE"), importJob, now));
  return overviews;
}

/** For the owner only. Three days of imports. */
export const recentImports = (dealerSlug: string) =>
  prisma.importRun.findMany({ where: { dealerSlug }, orderBy: { startedAt: "desc" }, take: 24 });
