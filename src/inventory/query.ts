import { cache } from "react";
import { prisma } from "@/db/client";
import type { BodyType, Vehicle } from "@/generated/prisma/client";
import { matchesSearch } from "./search";

export type InventoryType = BodyType | "SOLD";
export type InventorySort = "newest" | "price" | "miles";

/** A vehicle the public may see. Link to it with `slug`, which is unique within the dealer. */
export type PublicVehicle = Vehicle & { slug: string };

/** How long a sold car stays visible after `soldAt`. */
const SOLD_VISIBLE_MS = 14 * 24 * 60 * 60 * 1000;

function slugify(text: string): string {
  return text
    .normalize("NFKD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "");
}

const vinText = (vin: string) => vin.toLowerCase().replace(/[^a-z0-9]/g, "");
const vinEnding = (vin: string) => vinText(vin).slice(-6);
const slugWith = (v: Pick<Vehicle, "year" | "make" | "model">, vinPart: string) =>
  slugify(`${v.year}-${v.make}-${v.model}-${vinPart}`);

/**
 * `2020-honda-civic-000001`. Two cars can in theory share this; `PublicVehicle.slug` is the
 * one to link to, because it tells such cars apart.
 */
export function vehicleSlug(v: Pick<Vehicle, "year" | "make" | "model" | "vin">): string {
  return slugWith(v, vinEnding(v.vin));
}

/**
 * Every car this dealer's site may show (listed, or sold within 14 days), newest first. Cars that came with
 * the same import, as all do at first, are told apart by model year and then by mileage.
 * When cars share the same short slug, the one seen first keeps it and the others use their
 * full VIN. `cache` makes the lists, counts and page of one request share a single query.
 */
const publicVehicles = cache(async (dealerSlug: string): Promise<PublicVehicle[]> => {
  const vehicles = await prisma.vehicle.findMany({
    where: {
      dealerSlug,
      OR: [{ status: "LISTED" }, { status: "SOLD", soldAt: { gte: new Date(Date.now() - SOLD_VISIBLE_MS) } }],
    },
    // For the slugs: this order never changes, so neither does who keeps the short one.
    orderBy: [{ firstSeenAt: "asc" }, { vin: "asc" }],
  });
  const taken = new Set<string>();
  const withSlugs = vehicles.map((v) => {
    const short = vehicleSlug(v);
    const slug = taken.has(short) ? slugWith(v, vinText(v.vin)) : short;
    taken.add(slug);
    return { ...v, slug };
  });
  return withSlugs.sort(
    (a, b) =>
      b.firstSeenAt.getTime() - a.firstSeenAt.getTime() ||
      b.year - a.year ||
      unknownLast(a.mileage) - unknownLast(b.mileage) ||
      (a.vin < b.vin ? -1 : 1),
  );
});

/** Sort key that puts 0 ("unknown") last. Array sort is stable, so ties stay newest first. */
const unknownLast = (n: number) => n || Number.MAX_SAFE_INTEGER;

/** Listed cars of one type (or all types), or those of them that a search finds. Sold cars appear only when `type` is "SOLD". */
export async function listVehicles(
  dealerSlug: string,
  { type, sort = "newest", q }: { type?: InventoryType; sort?: InventorySort; q?: string },
): Promise<PublicVehicle[]> {
  const vehicles = (await publicVehicles(dealerSlug)).filter(
    (v) =>
      (type === "SOLD" ? v.status === "SOLD" : v.status === "LISTED" && (!type || v.bodyType === type)) &&
      (!q || matchesSearch(v, q)),
  );
  if (sort === "price") vehicles.sort((a, b) => unknownLast(a.price) - unknownLast(b.price));
  if (sort === "miles") vehicles.sort((a, b) => unknownLast(a.mileage) - unknownLast(b.mileage));
  return vehicles;
}

/** ALL and the body types count listed cars; SOLD counts the cars in the Sold tab. With a search, only what it finds. */
export async function countsByType(dealerSlug: string, q?: string): Promise<Record<InventoryType | "ALL", number>> {
  const counts = { ALL: 0, CAR: 0, TRUCK: 0, SUV: 0, VAN: 0, OTHER: 0, SOLD: 0 };
  for (const v of await publicVehicles(dealerSlug)) {
    if (q && !matchesSearch(v, q)) continue;
    if (v.status === "SOLD") counts.SOLD++;
    else {
      counts.ALL++;
      counts[v.bodyType]++;
    }
  }
  return counts;
}

/**
 * The car at a slug, or null. A slug that is no longer current (the feed corrected the model,
 * say) still finds its car when the VIN part matches exactly one; the caller can tell by
 * comparing `vehicle.slug` and should redirect.
 */
export async function getVehicle(dealerSlug: string, slug: string): Promise<PublicVehicle | null> {
  const vehicles = await publicVehicles(dealerSlug);
  const current = vehicles.find((v) => v.slug === slug);
  if (current) return current;

  const vinPart = slug.toLowerCase().split("-").at(-1);
  if (!vinPart) return null;
  const matches = vehicles.filter((v) => vinPart === vinEnding(v.vin) || vinPart === vinText(v.vin));
  return matches.length === 1 ? matches[0] : null;
}

/** Up to 3 other listed cars of the same type from the same dealer, nearest in price first. */
export async function similarVehicles(vehicle: Vehicle): Promise<PublicVehicle[]> {
  // A price of 0 is unknown: such a car comes last, and without our own price none is nearer.
  const distance = (price: number) =>
    vehicle.price === 0 ? 0 : price === 0 ? Number.MAX_SAFE_INTEGER : Math.abs(price - vehicle.price);
  return (await listVehicles(vehicle.dealerSlug, { type: vehicle.bodyType }))
    .filter((v) => v.id !== vehicle.id)
    .sort((a, b) => distance(a.price) - distance(b.price))
    .slice(0, 3);
}
