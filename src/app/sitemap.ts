import type { MetadataRoute } from "next";
import { currentDealer } from "@/dealers";
import { siteUrl } from "@/dealers/format";
import { landingPaths } from "@/inventory/landing";
import { countsByType, listVehicles } from "@/inventory/query";

const PAGES = ["/", "/finance", "/sell", "/visit", "/about", "/faq", "/contact", "/privacy", "/texting-terms"];

/** The site's own pages, those for types in stock and nearby cities, and this dealer's listed cars. Sold cars are left out: their pages end soon. */
export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  const dealer = await currentDealer();
  const [vehicles, counts] = await Promise.all([listVehicles(dealer.slug, {}), countsByType(dealer.slug)]);
  const paths = [...PAGES, ...landingPaths(dealer, counts), ...vehicles.map((v) => `/cars/${v.slug}`)];
  return paths.map((path) => ({ url: siteUrl(dealer, path) }));
}
