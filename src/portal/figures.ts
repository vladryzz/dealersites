import { prisma } from "@/db/client";
import { allDealers, type DealerConfig } from "@/dealers";
import { failedSteps } from "@/leads/delivery";
import { attentionOf } from "@/watch/attention";
import { jobStates, type JobState } from "@/watch/jobs";
import { dealerTroubles } from "@/watch/troubles";
import type { StepLead } from "./status";

export const FIGURE_DAYS = 30;
const DAY_MS = 24 * 60 * 60 * 1000;

/** The figures of some leads. Held leads are counted, but nothing is to be sent for them, so none of them failed. */
export function leadFigures(all: StepLead[]) {
  const leads = all.filter(({ heldReason }) => heldReason === null);
  return {
    leads: all.length,
    heldLeads: all.length - leads.length,
    failedSteps: leads.flatMap(failedSteps).length,
  };
}

async function overviewOf(dealer: DealerConfig, importJob: JobState["state"], now: Date) {
  const leads = await prisma.lead.findMany({
    where: { dealerSlug: dealer.slug, createdAt: { gt: new Date(now.getTime() - FIGURE_DAYS * DAY_MS) } },
    select: { createdAt: true, adfStatus: true, adfUnclear: true, adfProblem: true, heldReason: true },
  });
  const attention = await attentionOf(dealer, now);
  return {
    dealer,
    ...leadFigures(leads),
    ...attention,
    /** The owner gets an email about the troubles. Held leads have an email of their own. */
    needsAttention: attention.newHeldLeads > 0 || dealerTroubles(dealer, attention, importJob, now).length > 0,
  };
}

export type DealerOverview = Awaited<ReturnType<typeof overviewOf>>;

/** For the owner only: every dealer with the figures of the last FIGURE_DAYS days. */
export async function dealerOverview(now = new Date(), jobs?: JobState[]): Promise<DealerOverview[]> {
  const importJob = (jobs ?? (await jobStates(now))).find(({ name }) => name === "import-inventory")!.state;
  const overviews: DealerOverview[] = [];
  for (const dealer of allDealers()) overviews.push(await overviewOf(dealer, importJob, now));
  return overviews;
}

/** For the owner only. Three days of imports. */
export const recentImports = (dealerSlug: string) =>
  prisma.importRun.findMany({ where: { dealerSlug }, orderBy: { startedAt: "desc" }, take: 24 });
