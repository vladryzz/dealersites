import { ArrowLeft } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { CallForPrice } from "@/components/CallForPrice";
import { CheckAvailability } from "@/components/CheckAvailability";
import { JsonLd } from "@/components/JsonLd";
import { PhotoGallery } from "@/components/PhotoGallery";
import { SoldBadge } from "@/components/SoldBadge";
import { currentDealer } from "@/dealers";
import { formatMiles, formatPrice, vehicleTitle } from "@/inventory/format";
import { carJsonLd } from "@/inventory/json-ld";
import { getVehicle, type PublicVehicle } from "@/inventory/query";

type Props = { params: Promise<{ slug: string }> };

/** The dealer's car at this URL: 404 when there is none, redirect when its slug has changed. */
async function loadCar(params: Props["params"]) {
  const { slug } = await params;
  const dealer = await currentDealer();
  const vehicle = await getVehicle(dealer.slug, slug);
  if (!vehicle) notFound();
  if (vehicle.slug !== slug) redirect(`/cars/${vehicle.slug}`);
  return { dealer, vehicle };
}

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { dealer, vehicle } = await loadCar(params);
  const title = vehicleTitle(vehicle);
  const details = [formatPrice(vehicle.price), formatMiles(vehicle.mileage), vehicle.exteriorColor].filter(Boolean);
  const place = `${dealer.name} in ${dealer.address.city}, ${dealer.address.state}`;
  return {
    title: vehicle.status === "SOLD" ? `${title} (sold)` : title,
    description: `${[title, ...details].join(", ")}. ${place}.`,
    alternates: { canonical: `/cars/${vehicle.slug}` },
    // The page ends 14 days after the sale, so keep it out of search results.
    robots: vehicle.status === "SOLD" ? { index: false } : undefined,
    openGraph: { title, images: vehicle.photos.slice(0, 1) },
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

export default async function VehiclePage({ params }: Props) {
  const { dealer, vehicle } = await loadCar(params);
  const title = vehicleTitle(vehicle);
  const sold = vehicle.status === "SOLD";
  const price = formatPrice(vehicle.price);
  const miles = formatMiles(vehicle.mileage);

  return (
    <>
      <div className="mx-auto max-w-7xl px-5 pt-4 pb-16 sm:px-8 lg:pt-8 lg:pb-24">
        <Link
          href="/#cars"
          className="inline-flex min-h-11 items-center gap-2 font-medium text-ink-2 underline-offset-4 hover:text-ink hover:underline"
        >
          <ArrowLeft aria-hidden className="size-4" strokeWidth={1.5} />
          All vehicles
        </Link>
        {/* On phones: photos, price and call button, then details. Wide: details sit under the photos. */}
        <div className="mt-3 grid gap-x-14 gap-y-10 lg:grid-cols-[8fr_5fr] lg:grid-rows-[auto_1fr]">
          <PhotoGallery photos={vehicle.photos} title={title} />

          <div className="lg:row-span-2">
            <div className="lg:sticky lg:top-8">
              {sold && <SoldBadge className="mb-4" />}
              <h1 className="text-3xl leading-tight font-semibold tracking-tight text-balance">{title}</h1>
              {price ? (
                <p className={`mt-3 text-3xl font-semibold tracking-tight tabular-nums ${sold ? "text-ink-2" : ""}`}>
                  {sold && <span className="block text-base font-normal tracking-normal">Last listed at</span>}
                  {price}
                </p>
              ) : (
                !sold && <CallForPrice dealer={dealer} className="mt-4 text-2xl font-semibold tracking-tight" />
              )}
              {miles && <p className="mt-1 text-ink-2 tabular-nums">{miles}</p>}
              <div className="mt-8">
                {sold ? (
                  <div className="rounded-xl bg-well p-5 sm:p-6">
                    <p className="text-lg font-semibold tracking-tight">This vehicle has been sold</p>
                    <Link
                      href="/#cars"
                      className="mt-5 inline-flex h-12 items-center rounded-[10px] bg-accent px-5 font-semibold text-accent-ink transition hover:opacity-90 motion-safe:active:scale-[.97]"
                    >
                      See what is for sale
                    </Link>
                  </div>
                ) : (
                  <CheckAvailability dealer={dealer} />
                )}
              </div>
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
