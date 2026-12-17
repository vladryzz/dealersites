import type { InventorySort, InventoryType } from "./query";

export type InventoryFilter = { type?: InventoryType; sort: InventorySort };

const TYPES: readonly InventoryType[] = ["CAR", "TRUCK", "SUV", "VAN", "OTHER", "SOLD"];
const SORTS: readonly InventorySort[] = ["newest", "price", "miles"];

type Param = string | string[] | undefined;

/** Reads ?type= and ?sort=. Anything invalid falls back to all listed cars, newest first. */
export function parseInventoryFilter(params: { type?: Param; sort?: Param }): InventoryFilter {
  const { type, sort } = params;
  return {
    type: typeof type === "string" ? TYPES.find((t) => t === type.toUpperCase()) : undefined,
    sort: SORTS.find((s) => s === sort) ?? "newest",
  };
}

function query({ type, sort }: InventoryFilter): string {
  const params = new URLSearchParams();
  if (type) params.set("type", type.toLowerCase());
  if (sort !== "newest") params.set("sort", sort);
  return params.size > 0 ? `?${params}` : "";
}

/** Home page link for a filter, pointing at the inventory section. */
export const inventoryHref = (filter: InventoryFilter) => `/${query(filter)}#cars`;

/** A car's page. It keeps the filter of the list, so its link back leads to the same one. */
export const carHref = (slug: string, filter: InventoryFilter) => `/cars/${slug}${query(filter)}`;
