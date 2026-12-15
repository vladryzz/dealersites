import type { DealerConfig } from "@/dealers";
import { directionsHref } from "@/dealers/format";
import { CallButton } from "./CallButton";
import { HoursList } from "./HoursList";

export function VisitBlock({ dealer }: { dealer: DealerConfig }) {
  const { street, city, state, zip } = dealer.address;
  return (
    <section aria-labelledby="visit-heading" className="bg-tint">
      <div className="mx-auto grid max-w-7xl gap-10 px-5 py-16 sm:px-8 lg:grid-cols-[7fr_5fr] lg:items-center lg:gap-16 lg:py-24">
        <div>
          <h2 id="visit-heading" className="text-lg font-semibold">
            Visit us
          </h2>
          <address className="mt-2 text-3xl leading-tight font-semibold tracking-tight not-italic">
            {street}
            <br />
            {city}, {state} {zip}
          </address>
          <div className="mt-8 flex flex-wrap gap-3">
            <a
              href={directionsHref(dealer)}
              className="inline-flex h-12 items-center rounded-[10px] bg-ink px-5 font-semibold text-bg transition hover:opacity-85 motion-safe:active:scale-[.97]"
            >
              Get directions
            </a>
            <CallButton dealer={dealer} variant="quiet" />
          </div>
        </div>
        <div className="rounded-xl border border-line bg-surface px-6 py-3">
          <HoursList dealer={dealer} />
        </div>
      </div>
    </section>
  );
}
