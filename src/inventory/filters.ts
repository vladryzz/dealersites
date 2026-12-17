import type { InventorySort, InventoryType } from "./query";

/** `q` is what somebody searched for; see search.ts. */
export type InventoryFilter = { type?: InventoryType; sort: InventorySort; q?: string };

const TYPES: readonly InventoryType[] = ["CAR", "TRUCK", "SUV", "VAN", "OTHER", "SOLD"];
const SORTS: readonly InventorySort[] = ["newest", "price", "miles"];

type Param = string | string[] | undefined;

/** Nobody's car has a longer name. */
export const MAX_SEARCH = 80;

/** Reads ?type=, ?sort= and ?q=. Anything invalid falls back to all listed cars, newest first. */
export function parseInventoryFilter(params: { type?: Param; sort?: Param; q?: Param }): InventoryFilter {
  const { type, sort, q } = params;
  const search = typeof q === "string" ? q.replace(/[\s\p{Cc}]+/gu, " ").trim().slice(0, MAX_SEARCH).trim() : "";
  return {
    type: typeof type === "string" ? TYPES.find((t) => t === type.toUpperCase()) : undefined,
    sort: SORTS.find((s) => s === sort) ?? "newest",
    ...(search && { q: search }),
  };
}

/** Home page link for a filter, pointing at the inventory section. */
export function inventoryHref({ type, sort, q }: InventoryFilter): string {
  const params = new URLSearchParams();
  if (q) params.set("q", q);
  if (type) params.set("type", type.toLowerCase());
  if (sort !== "newest") params.set("sort", sort);
  const query = params.toString();
  return `/${query ? `?${query}` : ""}#cars`;
}
