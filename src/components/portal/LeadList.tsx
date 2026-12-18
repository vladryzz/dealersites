import { Inbox } from "lucide-react";
import Link from "next/link";
import type { DealerConfig } from "@/dealers";
import { siteUrl } from "@/dealers/format";
import type { ListedLead } from "@/portal/leads";
import { buttonClass } from "../button";
import { LeadTable } from "./LeadTable";

/** A page of one dealer's leads, with the way to older ones. */
export function LeadList({ leads, older, isFirstPage, dealer, path }: {
  leads: ListedLead[];
  /** The last lead shown, if there are more. */
  older: string | null;
  isFirstPage: boolean;
  dealer: DealerConfig;
  /** The page this list is on. */
  path: string;
}) {
  if (leads.length === 0) {
    return (
      <div className="rounded-xl border border-line bg-surface p-6 sm:p-8">
        <Inbox aria-hidden className="size-8 text-ink-2" strokeWidth={1.5} />
        <p className="mt-4 text-lg font-semibold tracking-tight">{isFirstPage ? "No leads yet" : "No older leads"}</p>
        {isFirstPage && (
          <>
            <p className="mt-1 max-w-md text-ink-2">When someone sends a form on the website, it goes to DealerCenter and shows up here too.</p>
            <a href={siteUrl(dealer)} className={`${buttonClass("quiet")} mt-5`}>
              Open the website
            </a>
          </>
        )}
      </div>
    );
  }
  return (
    <>
      <LeadTable leads={leads} timeZone={dealer.timeZone} now={new Date()} />
      {(older || !isFirstPage) && (
        <nav aria-label="More leads" className="mt-6 flex flex-wrap gap-3">
          {!isFirstPage && (
            <Link href={path} prefetch={false} className={buttonClass("quiet")}>
              Newest leads
            </Link>
          )}
          {older && (
            <Link href={`${path}?before=${older}`} prefetch={false} className={buttonClass("quiet")}>
              Older leads
            </Link>
          )}
        </nav>
      )}
    </>
  );
}
