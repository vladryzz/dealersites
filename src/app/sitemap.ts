import type { MetadataRoute } from "next";
import { currentDealer } from "@/dealers";
import { siteUrl } from "@/dealers/format";
import { listVehicles } from "@/inventory/query";

const PAGES = ["/", "/finance", "/sell", "/visit", "/about", "/faq", "/contact", "/privacy", "/texting-terms"];

/** The site's own pages and this dealer's listed cars. Sold cars are left out: their pages end soon. */
export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  const dealer = await currentDealer();
  const vehicles = await listVehicles(dealer.slug, {});
  const paths = [...PAGES, ...vehicles.map((v) => `/cars/${v.slug}`)];
  return paths.map((path) => ({ url: siteUrl(dealer, path) }));
}
