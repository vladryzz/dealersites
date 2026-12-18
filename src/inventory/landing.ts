import type { DealerConfig } from "@/dealers/schema";
import { TYPE_SLUGS } from "@/dealers/type-slugs";
import type { countsByType, InventoryType } from "./query";

type TypePage = { slug: (typeof TYPE_SLUGS)[number]; type: InventoryType; name: string };

/** Types with a page of their own. "Other" is nothing that anybody searches for. */
export const TYPE_PAGES: TypePage[] = [
  { slug: "trucks", type: "TRUCK", name: "Used trucks" },
  { slug: "suvs", type: "SUV", name: "Used SUVs" },
  // What the import files under "Cars": see mapBodyType.
  { slug: "sedans-and-coupes", type: "CAR", name: "Used sedans and coupes" },
  { slug: "vans", type: "VAN", name: "Used vans" },
];

export const landingHref = (slug: string) => `/used-cars/${slug}`;

export const typePage = (slug: string) => TYPE_PAGES.find((page) => page.slug === slug);

type Counts = Awaited<ReturnType<typeof countsByType>>;

/** For links and the sitemap: the types that are in stock, and every nearby city. */
export function landingPaths({ nearby = [] }: Pick<DealerConfig, "nearby">, counts: Counts): string[] {
  return [...TYPE_PAGES.filter(({ type }) => counts[type] > 0), ...nearby].map(({ slug }) => landingHref(slug));
}
