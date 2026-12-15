import type { Vehicle } from "@/generated/prisma/client";

/** "$18,500", or null when the price is unknown (0 means "Call for price"). */
export function formatPrice(price: number): string | null {
  return price > 0 ? `$${price.toLocaleString("en-US")}` : null;
}

/** "42,100 miles", or null when the mileage is unknown (0). */
export function formatMiles(mileage: number): string | null {
  return mileage > 0 ? `${mileage.toLocaleString("en-US")} ${mileage === 1 ? "mile" : "miles"}` : null;
}

export function vehicleTitle(v: Pick<Vehicle, "year" | "make" | "model" | "trim">): string {
  return [v.year, v.make, v.model, v.trim].filter(Boolean).join(" ");
}
