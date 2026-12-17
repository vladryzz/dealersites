import Link from "next/link";
import type { DealerConfig } from "@/dealers";
import { formatMiles, formatPrice, vehicleTitle } from "@/inventory/format";
import type { PublicVehicle } from "@/inventory/query";
import { CallButton } from "./CallButton";
import { CallForPrice } from "./CallForPrice";
import { BLEED_RIGHT, DealerSign, hoursFacts } from "./DealerSign";
import { HeroPhoto } from "./HeroPhoto";

function HeroCaption({ vehicle, dealer }: { vehicle: PublicVehicle; dealer: DealerConfig }) {
  const price = formatPrice(vehicle.price);
  return (
    <div className="relative z-10 mr-5 ml-4 -mt-10 rounded-xl border border-line bg-surface px-5 py-4 shadow-satellite transition-transform motion-safe:hover:-translate-y-0.5 sm:absolute sm:top-full sm:left-8 sm:mx-0 sm:-mt-11 sm:min-w-72">
      {/* The link's ::after covers the caption, so all of it is clickable. */}
      <Link
        href={`/cars/${vehicle.slug}`}
        className="font-semibold wrap-anywhere after:absolute after:inset-0 after:rounded-xl focus-visible:outline-none focus-visible:after:outline-2 focus-visible:after:outline-offset-4 focus-visible:after:outline-ink"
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
  const { name, address } = dealer;
  const sign = (
    // No label for screen readers: the header has just said the name.
    <DealerSign
      text={name}
      facts={[{ label: `${address.city}, ${address.state}`, value: address.street }, ...hoursFacts(dealer)]}
    />
  );
  return (
    <section className="mx-auto max-w-7xl px-5 pt-8 sm:px-8 lg:pt-12">
      <div className="grid gap-x-8 sm:grid-cols-[1fr_auto] sm:items-end">
        <h1 className="text-[2.5rem] leading-[1.05] font-semibold tracking-[-0.03em] text-balance sm:col-span-2 sm:text-[3.25rem] lg:text-6xl xl:col-span-1">
          Used cars in {address.city}, {address.state}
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
