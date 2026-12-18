import Link from "next/link";
import type { DealerConfig } from "@/dealers";
import { landingHref, TYPE_PAGES } from "@/inventory/landing";
import type { countsByType } from "@/inventory/query";

/** To the pages for each type in stock and each nearby city, apart from the one that is open. Nothing without any. */
export function BrowseLinks({
  dealer,
  counts,
  current,
}: {
  dealer: DealerConfig;
  counts: Awaited<ReturnType<typeof countsByType>>;
  current?: string;
}) {
  const links = [
    ...TYPE_PAGES.filter(({ type }) => counts[type] > 0).map(({ slug, name }) => ({ slug, label: `${name} in ${dealer.address.city}` })),
    ...(dealer.nearby ?? []).map(({ slug, city, state }) => ({ slug, label: `Used cars near ${city}, ${state}` })),
  ].filter(({ slug }) => slug !== current);
  if (links.length === 0) return null;
  return (
    <nav aria-label="More used cars" className="mx-auto max-w-7xl px-5 pt-14 sm:px-8 lg:pt-18">
      <ul className="flex flex-wrap gap-x-8 border-t border-line pt-4">
        {links.map(({ slug, label }) => (
          <li key={slug}>
            <Link
              href={landingHref(slug)}
              prefetch={false}
              className="inline-flex min-h-11 items-center font-medium underline decoration-line-strong underline-offset-4 hover:decoration-ink"
            >
              {label}
            </Link>
          </li>
        ))}
      </ul>
    </nav>
  );
}
