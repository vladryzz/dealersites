import Link from "next/link";
import type { DealerConfig } from "@/dealers";
import { groupHours } from "@/dealers/format";
import { formatMiles, formatPrice, vehicleTitle } from "@/inventory/format";
import type { PublicVehicle } from "@/inventory/query";
import { CallButton } from "./CallButton";
import { CallForPrice } from "./CallForPrice";
import { HeroPhoto } from "./HeroPhoto";

/** From the page margin to the right edge of the window, as a negative margin and as padding. */
const BLEED_RIGHT = "-mr-5 sm:-mr-8 xl:mr-[calc(-2rem-(100vw-80rem)/2)]";
const PAGE_MARGIN_RIGHT = "pr-5 sm:pr-8 xl:pr-[calc(2rem+(100vw-80rem)/2)]";

/**
 * Like the sign out front, for when there is no photo to show: the name set exactly as wide as
 * the panel, then where and when. 58 is about the width of one capital at font size 100;
 * `textLength` adjusts the letter spacing to make up the difference, so any name fits the line.
 */
function HeroSign({ dealer }: { dealer: DealerConfig }) {
  const { name, address } = dealer;
  const nameWidth = name.length * 58;
  const facts = [
    { label: `${address.city}, ${address.state}`, value: address.street },
    ...groupHours(dealer.hours).map(({ days, hours }) => ({ label: days, value: hours })),
  ];
  return (
    <div className={`rounded-l-[18px] bg-deep py-8 pl-5 text-on-deep sm:py-10 sm:pl-10 dark:border dark:border-r-0 dark:border-line ${PAGE_MARGIN_RIGHT}`}>
      {/* Hidden from screen readers: the header has just said the name. */}
      <svg aria-hidden viewBox={`0 0 ${nameWidth} 72`} className="w-full overflow-visible fill-current">
        <text y="72" textLength={nameWidth} className="text-[100px] font-semibold">
          {name}
        </text>
      </svg>
      <dl className="mt-8 grid gap-x-8 gap-y-5 border-t border-on-deep/15 pt-6 max-sm:grid-cols-2 sm:mt-10 sm:grid-flow-col sm:justify-between">
        {facts.map(({ label, value }) => (
          <div key={label}>
            <dt className="text-sm text-on-deep-2">{label}</dt>
            <dd className="mt-1 font-medium tabular-nums">{value}</dd>
          </div>
        ))}
      </dl>
    </div>
  );
}

function HeroCaption({ vehicle, dealer }: { vehicle: PublicVehicle; dealer: DealerConfig }) {
  const price = formatPrice(vehicle.price);
  return (
    <div className="relative z-10 mr-5 ml-4 -mt-10 rounded-xl border border-line bg-surface px-5 py-4 shadow-satellite transition-transform motion-safe:hover:-translate-y-0.5 sm:absolute sm:top-full sm:left-8 sm:mx-0 sm:-mt-11 sm:min-w-72">
      {/* The link's ::after covers the caption, so all of it is clickable. */}
      <Link
        href={`/cars/${vehicle.slug}`}
        className="font-semibold after:absolute after:inset-0 after:rounded-xl focus-visible:outline-none focus-visible:after:outline-2 focus-visible:after:outline-offset-4 focus-visible:after:outline-ink"
      >
        {vehicleTitle(vehicle)}
      </Link>
      <div className="mt-1 flex flex-wrap items-baseline justify-between gap-x-6 tabular-nums">
        {price ? (
          <p className="text-2xl font-semibold tracking-tight">{price}</p>
        ) : (
          <CallForPrice dealer={dealer} className="font-medium" />
        )}
        <p className="text-ink-2">{formatMiles(vehicle.mileage)}</p>
      </div>
    </div>
  );
}

/**
 * Headline and buttons in one row, then the newest car's photo as a wide band that runs off the
 * right edge of the window. `vehicle` is the newest listed car that has a photo, if there is one.
 */
export function Hero({
  dealer,
  vehicle,
  listedCount,
}: {
  dealer: DealerConfig;
  vehicle: PublicVehicle | undefined;
  listedCount: number;
}) {
  const sign = <HeroSign dealer={dealer} />;
  return (
    <section className="mx-auto max-w-7xl px-5 pt-8 sm:px-8 lg:pt-12">
      <div className="grid gap-x-8 sm:grid-cols-[1fr_auto] sm:items-end">
        <h1 className="text-[2.5rem] leading-[1.05] font-semibold tracking-[-0.03em] text-balance sm:col-span-2 sm:text-[3.25rem] lg:text-6xl xl:col-span-1">
          Used cars in {dealer.address.city}, {dealer.address.state}
        </h1>
        <p className="mt-3 text-lg text-balance text-ink-2 sm:self-center xl:col-start-1 xl:mt-4">{dealer.tagline}</p>
        <div className="mt-6 flex gap-3 sm:mt-3 xl:col-start-2 xl:row-span-2 xl:row-start-1 xl:mt-0">
          {listedCount > 0 && (
            <Link
              href="/#cars"
              className="inline-flex h-12 items-center justify-center rounded-[10px] bg-accent px-5 font-semibold text-accent-ink transition hover:opacity-90 motion-safe:active:scale-[.97] max-sm:grow"
            >
              See {listedCount === 1 ? "the 1 vehicle" : `all ${listedCount} vehicles`}
            </Link>
          )}
          <CallButton dealer={dealer} variant="quiet" shortOnPhones={listedCount > 0} />
        </div>
      </div>
      <div className={`mt-8 lg:mt-10 ${BLEED_RIGHT}`}>
        {vehicle ? (
          <HeroPhoto
            src={vehicle.photos[0]}
            alt={vehicleTitle(vehicle)}
            caption={<HeroCaption vehicle={vehicle} dealer={dealer} />}
            fallback={sign}
          />
        ) : (
          sign
        )}
      </div>
    </section>
  );
}
