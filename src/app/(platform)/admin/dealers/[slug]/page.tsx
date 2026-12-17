import { ChevronLeft } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { requireUser } from "@/auth/session";
import { ImportTable } from "@/components/portal/ImportTable";
import { LeadList } from "@/components/portal/LeadList";
import { PeopleTable } from "@/components/portal/PeopleTable";
import { PAGE_TITLE, SECTION_TITLE, Shell } from "@/components/portal/Shell";
import { Warning } from "@/components/portal/Warning";
import { WebsiteSwitch } from "@/components/portal/WebsiteSwitch";
import { allDealers } from "@/dealers";
import { tryReadAccount } from "@/dealers/website-state";
import { recentImports } from "@/portal/figures";
import { listLeads } from "@/portal/leads";
import { setWebsiteState } from "@/portal/owner-actions";
import { listPeople } from "@/portal/people";
import { formatTimeWithin } from "@/portal/format";
import { undelivered, undeliveredWords } from "@/watch/undelivered";

export const metadata: Metadata = { title: "Dealer" };

/** This long after a change, shoppers may still see the website as it was. */
const CHANGE_MS = 60_000;

type Props = { params: Promise<{ slug: string }>; searchParams: Promise<{ before?: string }> };

export default async function AdminDealerPage({ params, searchParams }: Props) {
  const user = await requireUser("OWNER");
  const { slug } = await params;
  const dealer = allDealers().find((d) => d.slug === slug);
  if (!dealer) notFound();
  const { before } = await searchParams;
  const list = await listLeads(user, { before, dealerSlug: slug });
  if (!list) notFound();
  const { state, since } = (await tryReadAccount(slug)) ?? { state: null, since: null };
  const imports = await recentImports(slug);
  const now = new Date();
  const people = await listPeople({ dealerSlug: slug }, now);
  const noticeProblem = await undelivered({ dealerSlug: slug }, now);
  return (
    <Shell user={user}>
      <Link
        href="/admin"
        prefetch={false}
        className="-mt-3 -ml-2 inline-flex min-h-11 items-center gap-1 rounded-lg pr-3 pl-1 font-medium text-ink-2 transition-colors hover:bg-well hover:text-ink"
      >
        <ChevronLeft aria-hidden className="size-5" strokeWidth={1.5} />
        All dealers
      </Link>
      <h1 className={`${PAGE_TITLE} mt-2`}>{dealer.name}</h1>
      <p className="mt-1 text-ink-2">Times are the dealership&apos;s, in {dealer.address.city}</p>
      {noticeProblem && (
        <div className="mt-6">
          <Warning
            note={`Since ${formatTimeWithin(noticeProblem.since, dealer.timeZone, now)}`}
            {...undeliveredWords(noticeProblem.problem, "dealer", dealer.notifyEmails.length)}
          />
        </div>
      )}
      <WebsiteSwitch
        actions={{
          ACTIVE: setWebsiteState.bind(null, slug, "ACTIVE"),
          PAYMENT_DUE: setWebsiteState.bind(null, slug, "PAYMENT_DUE"),
          PAUSED: setWebsiteState.bind(null, slug, "PAUSED"),
        }}
        state={state}
        since={since ? formatTimeWithin(since, dealer.timeZone, now) : undefined}
        isNew={since !== null && now.getTime() - since.getTime() < CHANGE_MS}
      />
      <h2 className={`${SECTION_TITLE} mt-14 mb-2`}>Leads</h2>
      <LeadList {...list} isFirstPage={before === undefined} dealer={dealer} path={`/admin/dealers/${slug}`} />
      <h2 className={`${SECTION_TITLE} mt-14 mb-2`}>Inventory imports</h2>
      <ImportTable runs={imports} timeZone={dealer.timeZone} now={now} />
      <h2 className={`${SECTION_TITLE} mt-14 mb-2`}>Who can sign in</h2>
      <PeopleTable people={people} timeZone={dealer.timeZone} now={now} canReset />
    </Shell>
  );
}
