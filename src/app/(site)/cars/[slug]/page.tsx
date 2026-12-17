import { ArrowLeft } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { buttonClass } from "@/components/button";
import { CallForPrice } from "@/components/CallForPrice";
import { CheckAvailability } from "@/components/CheckAvailability";
import { JsonLd } from "@/components/JsonLd";
import { PhotoGallery } from "@/components/PhotoGallery";
import { SoldBadge } from "@/components/SoldBadge";
import { currentDealer } from "@/dealers";
import { SHARE_PICTURE } from "@/dealers/share";
import { carHref, inventoryHref, parseInventoryFilter } from "@/inventory/filters";
import { formatMiles, formatPrice, vehicleTitle } from "@/inventory/format";
import { carJsonLd } from "@/inventory/json-ld";
import { getVehicle, type PublicVehicle } from "@/inventory/query";

type Props = {
  params: Promise<{ slug: string }>;
  /** The filter of the list that the visitor came from. */
  searchParams: Promise<{ type?: string | string[]; sort?: string | string[]; q?: string | string[] }>;
};

/** The dealer's car at this URL: 404 when there is none, redirect when its slug has changed. */
async function loadCar({ params, searchParams }: Props) {
  const { slug } = await params;
  const filter = parseInventoryFilter(await searchParams);
  const dealer = await currentDealer();
  const vehicle = await getVehicle(dealer.slug, slug);
  if (!vehicle) notFound();
  if (vehicle.slug !== slug) redirect(carHref(vehicle.slug, filter));
  return { dealer, vehicle, filter };
}

export async function generateMetadata(props: Props): Promise<Metadata> {
  const { dealer, vehicle } = await loadCar(props);
  const title = vehicleTitle(vehicle);
  const details = [formatPrice(vehicle.price), formatMiles(vehicle.mileage), vehicle.exteriorColor].filter(Boolean);
  const place = `${dealer.name} in ${dealer.address.city}, ${dealer.address.state}`;
  return {
    title: vehicle.status === "SOLD" ? `${title} (sold)` : title,
    description: `${[title, ...details].join(", ")}. ${place}.`,
    alternates: { canonical: `/cars/${vehicle.slug}` },
    // The page ends 14 days after the sale, so keep it out of search results.
    robots: vehicle.status === "SOLD" ? { index: false } : undefined,
    openGraph: { title, images: vehicle.photos[0] ?? SHARE_PICTURE },
  };
}

function specs(v: PublicVehicle): [label: string, value: string][] {
  const rows: [string, string | null][] = [
    ["Mileage", formatMiles(v.mileage)],
    ["Drivetrain", v.drivetrain],
    ["Transmission", v.transmission],
    ["Fuel", v.fuel],
    ["Exterior color", v.exteriorColor],
    ["Stock number", v.stockNumber || null],
    ["VIN", v.vin],
  ];
  return rows.filter((row): row is [string, string] => row[1] !== null);
}

export default async function VehiclePage(props: Props) {
  const { dealer, vehicle, filter } = await loadCar(props);
  const title = vehicleTitle(vehicle);
  const sold = vehicle.status === "SOLD";
  const price = formatPrice(vehicle.price);
  const miles = formatMiles(vehicle.mileage);

  return (
    <>
      <div className="mx-auto max-w-7xl px-5 pt-4 pb-16 sm:px-8 lg:pt-8 lg:pb-24">
        <Link
          href={inventoryHref(filter)}
          className="inline-flex min-h-11 items-center gap-2 font-medium text-ink-2 underline-offset-4 hover:text-ink hover:underline"
        >
          <ArrowLeft aria-hidden className="size-4" strokeWidth={1.5} />
          All vehicles
        </Link>
        {/* On phones: photos, price and call button, then details. Wide: details sit under the photos. */}
        <div className="mt-3 grid gap-x-14 gap-y-10 lg:grid-cols-[8fr_5fr] lg:grid-rows-[auto_1fr]">
          <PhotoGallery photos={vehicle.photos} title={title} />

          <div className="lg:row-span-2">
            {sold && <SoldBadge className="mb-4" />}
            <h1 className="text-3xl leading-tight font-semibold tracking-tight text-balance wrap-anywhere">{title}</h1>
            {price ? (
              <p className={`mt-3 text-3xl font-semibold tracking-tight tabular-nums ${sold ? "text-ink-2" : ""}`}>
                {sold && <span className="block text-base font-normal tracking-normal">Last listed at</span>}
                {price}
              </p>
            ) : (
              !sold && <CallForPrice dealer={dealer} className="mt-4 text-2xl font-semibold tracking-tight" />
            )}
            {miles && <p className="mt-1 text-ink-2 tabular-nums">{miles}</p>}
            {!sold && (
              <Link
                href={`/finance?car=${vehicle.slug}`}
                prefetch={false}
                className={`${buttonClass("quiet")} mt-5 max-sm:w-full`}
              >
                Apply for financing
              </Link>
            )}
            <div className="mt-8">
              {sold && (
                <div className="mb-4 rounded-xl bg-well p-5 sm:p-6">
                  <p className="text-lg font-semibold tracking-tight">This vehicle has been sold</p>
                  <Link href="/#cars" className={`${buttonClass("quiet")} mt-5`}>
                    See what is for sale
                  </Link>
                </div>
              )}
              <CheckAvailability dealer={dealer} vehicle={vehicle} />
            </div>
          </div>

          <div>
            <h2 className="text-lg font-semibold tracking-tight">Details</h2>
            <dl className="mt-3 grid gap-x-12 sm:grid-cols-2">
              {specs(vehicle).map(([label, value]) => (
                <div key={label} className="flex justify-between gap-6 border-b border-line py-3">
                  <dt className="text-ink-2">{label}</dt>
                  <dd className="min-w-0 text-right font-medium break-words tabular-nums">{value}</dd>
                </div>
              ))}
            </dl>
            {vehicle.description && (
              <>
                <h2 className="mt-12 text-lg font-semibold tracking-tight">About this vehicle</h2>
                <p className="mt-3 max-w-prose leading-relaxed break-words whitespace-pre-line">
                  {vehicle.description}
                </p>
              </>
            )}
          </div>
        </div>
      </div>
      <JsonLd data={carJsonLd(vehicle, dealer)} />
    </>
  );
}
