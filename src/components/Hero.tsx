import Link from "next/link";
import type { DealerConfig } from "@/dealers";
import { groupHours } from "@/dealers/format";
import { formatMiles, formatPrice, vehicleTitle } from "@/inventory/format";
import type { PublicVehicle } from "@/inventory/query";
import { CallButton } from "./CallButton";
import { CallForPrice } from "./CallForPrice";
import { HeroPhoto } from "./HeroPhoto";

/** Like the sign out front: the dealer's name and address, for when there is no photo to show. */
function HeroSign({ dealer }: { dealer: DealerConfig }) {
  return (
    <div className="flex aspect-4/3 flex-col justify-between rounded-[18px] bg-accent p-6 text-accent-ink sm:aspect-16/10 sm:p-10 lg:max-h-144 lg:rounded-r-none">
      <p className="text-5xl leading-[.95] font-bold tracking-tighter text-balance sm:text-8xl">{dealer.name}</p>
      <div className="flex flex-wrap justify-between gap-x-8 gap-y-3 sm:text-lg">
        <p>
          {dealer.address.street}
          <br />
          {dealer.address.city}, {dealer.address.state}
        </p>
        <p className="max-sm:hidden">
          {groupHours(dealer.hours).map(({ days, hours }) => (
            <span key={days} className="block tabular-nums">
              {days}, {hours === "Closed" ? "closed" : hours}
            </span>
          ))}
        </p>
      </div>
    </div>
  );
}

function HeroCaption({ vehicle, dealer }: { vehicle: PublicVehicle; dealer: DealerConfig }) {
  const price = formatPrice(vehicle.price);
  return (
    <div className="relative z-10 mx-4 -mt-10 rounded-xl border border-line bg-surface px-5 py-4 shadow-[0_12px_32px_-8px_rgb(40_30_20/.28)] transition-transform motion-safe:hover:-translate-y-0.5 sm:absolute sm:-bottom-8 sm:left-8 sm:mx-0 sm:mt-0 sm:min-w-72">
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

/** `vehicle` is the newest listed car that has a photo, if there is one. */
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
    <section className="overflow-x-clip">
      <div className="mx-auto grid max-w-7xl gap-10 px-5 pt-10 sm:px-8 lg:grid-cols-[5fr_7fr] lg:items-center lg:gap-14 lg:pt-16 lg:pb-8">
        <div>
          <h1 className="text-4xl leading-[1.05] font-semibold tracking-[-0.03em] text-balance sm:text-6xl">
            Used cars, trucks and SUVs in {dealer.address.city}, {dealer.address.state}
          </h1>
          <p className="mt-5 text-lg text-ink-2">{dealer.tagline}</p>
          <div className="mt-8 flex flex-wrap gap-3">
            {listedCount > 0 && (
              <Link
                href="/#cars"
                className="inline-flex h-12 items-center rounded-[10px] bg-accent px-5 font-semibold text-accent-ink transition hover:opacity-90 active:scale-[.98]"
              >
                See {listedCount === 1 ? "the 1 vehicle" : `all ${listedCount} vehicles`}
              </Link>
            )}
            <CallButton dealer={dealer} variant="quiet" />
          </div>
        </div>
        {/* On wide screens the picture runs off the right edge of the window. */}
        <div className="lg:mr-[calc(-2rem-max(0px,(100vw-80rem)/2))]">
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
      </div>
    </section>
  );
}
