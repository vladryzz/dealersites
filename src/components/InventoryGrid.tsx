import Link from "next/link";
import type { DealerConfig } from "@/dealers";
import { inventoryHref, type InventoryFilter } from "@/inventory/filters";
import type { countsByType, InventorySort, PublicVehicle } from "@/inventory/query";
import { buttonClass } from "./button";
import { CallButton } from "./CallButton";
import { Rise } from "./Rise";
import { TabRow } from "./TabRow";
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
  listedCount,
  filter,
}: {
  dealer: DealerConfig;
  vehicles: PublicVehicle[];
  /** Of what the search found, if there is one. */
  counts: Counts;
  /** All cars for sale, whatever was searched for. */
  listedCount: number;
  filter: InventoryFilter;
}) {
  const { type, sort, q } = filter;
  const active = TABS.find((t) => t.key === (type ?? "ALL"))!;
  // Only types that have something in them.
  const tabs = TABS.filter((t) => t.key === "ALL" || t.key === active.key || counts[t.key] > 0);
  // With cars of a single type and none sold, they would all lead to the same list.
  const isWorthTabs = tabs.some(({ key }) => key === "SOLD" || key === type || counts[key] !== counts.ALL);

  return (
    <section id="cars" aria-labelledby="cars-heading" className="-scroll-mt-4">
      <div className="mx-auto max-w-7xl px-5 pt-11 sm:px-8 lg:pt-18">
        <h2 id="cars-heading" className="text-[1.75rem] leading-tight font-semibold tracking-[-0.025em] sm:text-[2rem]">
          {type === "SOLD" ? "Recently sold" : "For sale now"}
        </h2>
        {q && vehicles.length > 0 && (
          <p className="mt-2 text-ink-2 wrap-anywhere">
            {vehicles.length} {vehicles.length === 1 ? "match" : "matches"} for “{q}”.{" "}
            <Link
              href={inventoryHref({ type, sort })}
              scroll={false}
              className="-my-2.5 inline-block py-2.5 font-medium text-ink underline underline-offset-4 hover:no-underline"
            >
              Clear search
            </Link>
          </p>
        )}
        <div className="mt-5.5 flex flex-col justify-between gap-x-8 gap-y-2 lg:flex-row lg:items-center">
          {isWorthTabs && (
            <nav aria-label="Vehicle type" className="min-w-0">
              <TabRow current={active.key}>
                {tabs.map(({ key, label }) => (
                  <li key={key}>
                    <Link
                      href={inventoryHref({ type: key === "ALL" ? undefined : key, sort, q })}
                      scroll={false}
                      aria-current={key === active.key ? "true" : undefined}
                      className="flex h-11 items-center rounded-[10px] border border-line bg-surface px-3.5 font-medium whitespace-nowrap transition hover:bg-well motion-safe:active:scale-[.97] aria-[current]:border-ink aria-[current]:bg-ink aria-[current]:text-bg lg:h-10"
                    >
                      {label}
                    </Link>
                  </li>
                ))}
              </TabRow>
            </nav>
          )}
          {vehicles.length > 1 && (
            <nav aria-label="Sort" className="flex items-center lg:-mr-3 lg:ml-auto">
              <span className="mr-2 text-ink-2">Sort by</span>
              {SORTS.map(({ key, label, description }) => (
                <Link
                  key={key}
                  href={inventoryHref({ type, sort: key, q })}
                  scroll={false}
                  aria-label={`${label}, ${description}`}
                  aria-current={key === sort ? "true" : undefined}
                  className="flex h-11 items-center px-3 font-medium text-ink-2 decoration-2 underline-offset-8 transition-colors hover:text-ink hover:underline hover:decoration-1 aria-[current]:text-ink aria-[current]:underline aria-[current]:decoration-2"
                >
                  {label}
                </Link>
              ))}
            </nav>
          )}
        </div>
        {vehicles.length > 0 ? (
          <ul className="car-grid mt-6 grid gap-x-6 gap-y-9 sm:grid-cols-2 lg:mt-7 lg:grid-cols-3">
            {vehicles.map((vehicle) => (
              <Rise as="li" key={vehicle.id} className="min-w-0">
                <VehicleCard vehicle={vehicle} dealer={dealer} filter={filter} />
              </Rise>
            ))}
          </ul>
        ) : (
          <div className="mt-6 rounded-2xl bg-tint px-6 py-10 sm:px-9 lg:mt-7">
            <p className="text-xl font-semibold tracking-tight wrap-anywhere">
              {q ? `${active.key === "ALL" ? "No cars match" : `Nothing under ${active.label} matches`} “${q}”` : active.empty}
            </p>
            <p className="mt-2 max-w-prose text-ink-2">
              {listedCount > 0
                ? "See everything on the lot, or call and tell us what you are looking for."
                : "Call and tell us what you are looking for."}
            </p>
            <div className="mt-6 flex flex-wrap gap-3">
              {listedCount > 0 && (
                <Link href={inventoryHref({ sort })} scroll={false} className={buttonClass("primary")}>
                  {listedCount === 1 ? "See the 1 vehicle" : `See all ${listedCount} vehicles`}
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
