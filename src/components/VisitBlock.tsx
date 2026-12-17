import type { DealerConfig } from "@/dealers";
import { directionsHref } from "@/dealers/format";
import { HoursList } from "./HoursList";

/** Hours, and the address as a button that opens the map. */
export function VisitBlock({ dealer, className = "" }: { dealer: DealerConfig; className?: string }) {
  return (
    <div className={`mx-auto max-w-7xl px-5 sm:px-8 ${className}`}>
      <section
        aria-labelledby="visit-heading"
        className="grid gap-x-10 gap-y-4 rounded-2xl border border-line bg-surface p-6 sm:p-9 lg:grid-cols-[1fr_1.2fr_auto] lg:items-center"
      >
        <h2 id="visit-heading" className="text-[1.75rem] leading-[1.15] font-semibold tracking-[-0.025em] sm:text-[2rem]">
          Visit the lot
        </h2>
        <HoursList dealer={dealer} />
        <a
          href={directionsHref(dealer)}
          className="inline-flex min-h-12 max-w-full items-center justify-self-start rounded-[10px] border border-line bg-surface px-5 py-2 font-semibold text-balance transition hover:bg-well motion-safe:active:scale-[.97] max-lg:mt-2 lg:max-w-72"
        >
          <span>
            <span className="sr-only">Directions to </span>
            {dealer.address.street}
          </span>
        </a>
      </section>
    </div>
  );
}
