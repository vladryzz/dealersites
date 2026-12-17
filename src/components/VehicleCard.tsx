import Link from "next/link";
import type { DealerConfig } from "@/dealers";
import { carHref, type InventoryFilter } from "@/inventory/filters";
import { formatMiles, formatPrice, vehicleTitle } from "@/inventory/format";
import type { PublicVehicle } from "@/inventory/query";
import { CallForPrice } from "./CallForPrice";
import { SoldBadge } from "./SoldBadge";
import { VehiclePhoto } from "./VehiclePhoto";

/** `filter` is the one of the list that the card is in. */
export function VehicleCard({ vehicle, dealer, filter }: { vehicle: PublicVehicle; dealer: DealerConfig; filter: InventoryFilter }) {
  const sold = vehicle.status === "SOLD";
  const price = formatPrice(vehicle.price);
  const facts = [formatMiles(vehicle.mileage), vehicle.drivetrain, vehicle.transmission].filter(Boolean);
  return (
    <article className="group relative">
      <div className="relative aspect-4/3 overflow-hidden rounded-xl bg-well">
        <VehiclePhoto
          src={vehicle.photos[0]}
          alt={vehicleTitle(vehicle)}
          className={`transition-transform duration-300 motion-safe:group-hover:scale-[1.025] ${sold ? "opacity-70" : ""}`}
        />
        {sold && <SoldBadge className="absolute top-3 left-3" />}
      </div>
      <div className="mt-4 flex items-baseline justify-between gap-4">
        <h3 className="min-w-0 text-lg wrap-anywhere leading-snug font-semibold tracking-tight">
          {/* The link's ::after covers the card, so the whole card is clickable. */}
          <Link
            href={carHref(vehicle.slug, filter)}
            className="underline-offset-4 group-hover:underline after:absolute after:inset-0 after:rounded-xl focus-visible:outline-none focus-visible:after:outline-2 focus-visible:after:outline-offset-4 focus-visible:after:outline-ink"
          >
            {vehicleTitle(vehicle)}
          </Link>
        </h3>
        {price && (
          <p className={`text-lg leading-snug font-semibold tabular-nums ${sold ? "text-ink-2" : ""}`}>
            {sold && <span className="sr-only">Last listed at </span>}
            {price}
          </p>
        )}
      </div>
      {facts.length > 0 && <p className="mt-1 text-ink-2 tabular-nums">{facts.join(" · ")}</p>}
      {!price && !sold && <CallForPrice dealer={dealer} className="mt-1 font-medium" />}
    </article>
  );
}
