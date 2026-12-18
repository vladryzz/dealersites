import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { BrowseLinks } from "@/components/BrowseLinks";
import { buttonClass } from "@/components/button";
import { CallButton } from "@/components/CallButton";
import { JsonLd } from "@/components/JsonLd";
import { VehicleCard } from "@/components/VehicleCard";
import { VisitBlock } from "@/components/VisitBlock";
import { currentDealer } from "@/dealers";
import { directionsHref, fullAddress, hoursText } from "@/dealers/format";
import { carListJsonLd } from "@/inventory/json-ld";
import { landingHref, typePage } from "@/inventory/landing";
import { countsByType, listVehicles } from "@/inventory/query";

type Props = { params: Promise<{ page: string }> };

/** Cars shown to shoppers from a nearby city. The home page has them all. */
const NEARBY_CARS = 6;

/** One type of car, or the way here from a nearby city. Null for anything else. */
async function loadPage({ params }: Props) {
  const { page } = await params;
  const dealer = await currentDealer();
  const { city, state } = dealer.address;

  const type = typePage(page);
  if (type) {
    const vehicles = await listVehicles(dealer.slug, { type: type.type });
    const title = `${type.name} in ${city}, ${state}`;
    const others = (dealer.nearby ?? []).map((near) => `${near.city}, ${near.state}`);
    return {
      dealer,
      page,
      vehicles,
      title,
      intro: `${dealer.name} is at ${fullAddress(dealer)}${others.length ? `, for drivers from ${[city, ...others].join(" and ")}` : ""}.`,
      type: type.type,
      near: undefined,
      // Nothing to find here at the moment. It stays open for whoever kept the address.
      isEmpty: vehicles.length === 0,
    };
  }

  const near = dealer.nearby?.find(({ slug }) => slug === page);
  if (!near) return null;
  return {
    dealer,
    page,
    vehicles: (await listVehicles(dealer.slug, {})).slice(0, NEARBY_CARS),
    title: `Used cars near ${near.city}, ${near.state}`,
    intro: near.way,
    type: undefined,
    near,
    isEmpty: false,
  };
}

export async function generateMetadata(props: Props): Promise<Metadata> {
  const loaded = await loadPage(props);
  if (!loaded) return { title: "Page not found" };
  const { dealer, page, title, isEmpty } = loaded;
  return {
    title,
    description: `${title}, at ${dealer.name}, ${fullAddress(dealer)}. Hours: ${hoursText(dealer.hours)}. Call ${dealer.phone}.`,
    alternates: { canonical: landingHref(page) },
    robots: isEmpty ? { index: false } : undefined,
  };
}

export default async function UsedCarsPage(props: Props) {
  const { dealer, page, vehicles, title, intro, type, near } = (await loadPage(props)) ?? notFound();
  const counts = await countsByType(dealer.slug);
  return (
    <>
      <div className="mx-auto max-w-7xl px-5 pt-8 sm:px-8 lg:pt-12">
        <h1 className="max-w-4xl text-[2.5rem] leading-[1.05] font-semibold tracking-[-0.03em] text-balance sm:text-[3.25rem] lg:text-6xl">{title}</h1>
        <p className="mt-4 max-w-prose text-lg text-pretty text-ink-2">{intro}</p>
        <div className="mt-6 flex flex-wrap gap-3">
          {near && (
            <a href={directionsHref(dealer, `${near.city}, ${near.state}`)} className={buttonClass("primary")}>
              Directions from {near.city}
            </a>
          )}
          <CallButton dealer={dealer} variant="quiet" />
        </div>

        <h2 className="mt-12 text-[1.75rem] leading-tight font-semibold tracking-[-0.025em] sm:text-[2rem] lg:mt-16">For sale now</h2>
        {vehicles.length > 0 ? (
          <ul className="mt-6 grid gap-x-6 gap-y-9 sm:grid-cols-2 lg:grid-cols-3">
            {vehicles.map((vehicle) => (
              <li key={vehicle.id} className="min-w-0">
                <VehicleCard vehicle={vehicle} dealer={dealer} filter={{ type, sort: "newest" }} />
              </li>
            ))}
          </ul>
        ) : (
          <p className="mt-3 max-w-prose text-ink-2">None are listed right now. Call and tell us what you are looking for.</p>
        )}
        {counts.ALL > vehicles.length && (
          <Link href="/#cars" className={`${buttonClass("quiet")} mt-9`}>
            See all {counts.ALL} vehicles
          </Link>
        )}
      </div>
      <BrowseLinks dealer={dealer} counts={counts} current={page} />
      <VisitBlock dealer={dealer} className="pt-14 pb-22 lg:pt-18" />
      {vehicles.length > 0 && <JsonLd data={carListJsonLd(vehicles, dealer)} />}
    </>
  );
}
