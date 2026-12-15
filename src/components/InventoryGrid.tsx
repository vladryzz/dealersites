import Link from "next/link";
import type { DealerConfig } from "@/dealers";
import { inventoryHref, type InventoryFilter } from "@/inventory/filters";
import type { countsByType, InventorySort, PublicVehicle } from "@/inventory/query";
import { CallButton } from "./CallButton";
import { VehicleCard } from "./VehicleCard";

type Counts = Awaited<ReturnType<typeof countsByType>>;
type TabKey = keyof Counts;

const TABS: { key: TabKey; label: string; empty: string }[] = [
  { key: "ALL", label: "All", empty: "No vehicles are listed right now" },
  { key: "CAR", label: "Cars", empty: "No cars are listed right now" },
  { key: "TRUCK", label: "Trucks", empty: "No trucks are listed right now" },
  { key: "SUV", label: "SUVs", empty: "No SUVs are listed right now" },
  { key: "VAN", label: "Vans", empty: "No vans are listed right now" },
  { key: "OTHER", label: "Other", empty: "Nothing else is listed right now" },
  { key: "SOLD", label: "Sold", empty: "Nothing sold in the last two weeks" },
];

const SORTS: { key: InventorySort; label: string; description: string }[] = [
  { key: "newest", label: "Newest", description: "newest first" },
  { key: "price", label: "Price", description: "lowest price first" },
  { key: "miles", label: "Miles", description: "lowest miles first" },
];

/** Type tabs, sort control and cards. Tabs and sort are links, so they work without JavaScript. */
export function InventoryGrid({
  dealer,
  vehicles,
  counts,
  filter,
}: {
  dealer: DealerConfig;
  vehicles: PublicVehicle[];
  counts: Counts;
  filter: InventoryFilter;
}) {
  const active = TABS.find((t) => t.key === (filter.type ?? "ALL"))!;
  // "Other" is only worth a tab when the dealer has something in it.
  const tabs = TABS.filter((t) => t.key !== "OTHER" || counts.OTHER > 0 || active.key === "OTHER");

  return (
    <section id="cars" aria-labelledby="cars-heading" className="scroll-mt-4">
      <div className="mx-auto max-w-7xl px-5 py-16 sm:px-8 lg:py-24">
        <h2 id="cars-heading" className="text-3xl font-semibold tracking-tight">
          {filter.type === "SOLD" ? "Recently sold" : "For sale now"}
        </h2>
        <div className="mt-6 flex flex-col justify-between gap-x-8 gap-y-4 lg:flex-row lg:items-center">
          <nav aria-label="Vehicle type">
            <ul className="flex flex-wrap gap-2">
              {tabs.map(({ key, label }) => (
                <li key={key}>
                  <Link
                    href={inventoryHref({ type: key === "ALL" ? undefined : key, sort: filter.sort })}
                    scroll={false}
                    aria-current={key === active.key ? "true" : undefined}
                    className="flex h-11 items-center gap-2 rounded-[10px] border border-line bg-surface px-4 font-medium transition-colors hover:bg-well aria-[current]:border-transparent aria-[current]:bg-accent aria-[current]:text-accent-ink"
                  >
                    {label}
                    <span className="text-sm tabular-nums opacity-75">{counts[key]}</span>
                  </Link>
                </li>
              ))}
            </ul>
          </nav>
          <nav aria-label="Sort" className="flex items-center gap-1 lg:-mr-3">
            <span className="mr-2 text-ink-2">Sort by</span>
            {SORTS.map(({ key, label, description }) => (
              <Link
                key={key}
                href={inventoryHref({ type: filter.type, sort: key })}
                scroll={false}
                aria-label={`${label}, ${description}`}
                aria-current={key === filter.sort ? "true" : undefined}
                className="flex h-11 items-center rounded-[10px] px-3 font-medium text-ink-2 underline-offset-8 transition-colors hover:text-ink aria-[current]:text-ink aria-[current]:underline"
              >
                {label}
              </Link>
            ))}
          </nav>
        </div>
        {vehicles.length > 0 ? (
          <ul className="mt-10 grid gap-x-6 gap-y-12 sm:grid-cols-2 lg:grid-cols-3">
            {vehicles.map((vehicle) => (
              <li key={vehicle.id}>
                <VehicleCard vehicle={vehicle} dealer={dealer} />
              </li>
            ))}
          </ul>
        ) : (
          <div className="mt-10 rounded-xl bg-well px-6 py-12 sm:px-10">
            <p className="text-xl font-semibold tracking-tight">{active.empty}</p>
            <p className="mt-2 max-w-prose text-ink-2">
              {counts.ALL > 0
                ? "See everything on the lot, or call and tell us what you are looking for."
                : "Call and tell us what you are looking for."}
            </p>
            <div className="mt-6 flex flex-wrap gap-3">
              {counts.ALL > 0 && (
                <Link
                  href={inventoryHref({ sort: filter.sort })}
                  scroll={false}
                  className="inline-flex h-12 items-center rounded-[10px] bg-ink px-5 font-semibold text-white transition hover:opacity-85 active:scale-[.98]"
                >
                  See all {counts.ALL}
                </Link>
              )}
              <CallButton dealer={dealer} variant="quiet" />
            </div>
          </div>
        )}
      </div>
    </section>
  );
}
