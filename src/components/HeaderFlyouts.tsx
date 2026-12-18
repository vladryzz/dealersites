import { ArrowUpRight } from "lucide-react";
import Link from "next/link";
import type { DealerConfig } from "@/dealers";
import { directionsHref } from "@/dealers/format";
import { landingHref, TYPE_PAGES } from "@/inventory/landing";
import type { countsByType } from "@/inventory/query";
import { HoursList } from "./HoursList";

const ROW = "flex min-h-11 items-center justify-between gap-6 rounded-[14px] px-3.5 font-medium transition-colors hover:bg-ink/7";

/** "Used trucks" -> "Trucks" */
const shortName = (name: string) => name.replace(/^Used (.)/, (_, first: string) => first.toUpperCase());

/** Every type in stock, with how many. */
export function CarsFlyout({ counts }: { counts: Awaited<ReturnType<typeof countsByType>> }) {
  return (
    <ul className="w-64">
      <li>
        <Link href="/#cars" prefetch={false} className={ROW}>
          All vehicles <span className="text-ink-2 tabular-nums">{counts.ALL}</span>
        </Link>
      </li>
      {TYPE_PAGES.filter(({ type }) => counts[type] > 0).map(({ slug, type, name }) => (
        <li key={slug}>
          <Link href={landingHref(slug)} prefetch={false} className={ROW}>
            {shortName(name)} <span className="text-ink-2 tabular-nums">{counts[type]}</span>
          </Link>
        </li>
      ))}
    </ul>
  );
}

/** When the dealer is open, the way there, and the pages about it. */
export function VisitFlyout({ dealer }: { dealer: DealerConfig }) {
  return (
    <div className="w-84">
      <div className="px-3.5">
        <HoursList dealer={dealer} />
      </div>
      <ul className="mt-1 border-t border-ink/10 pt-2">
        <li>
          <a href={directionsHref(dealer)} className={ROW}>
            Get directions <ArrowUpRight aria-hidden className="size-4.5 text-ink-2" strokeWidth={1.5} />
          </a>
        </li>
        <li>
          <Link href="/about" prefetch={false} className={ROW}>
            About
          </Link>
        </li>
        <li>
          <Link href="/faq" prefetch={false} className={ROW}>
            FAQ
          </Link>
        </li>
      </ul>
    </div>
  );
}
