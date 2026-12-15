import type { MetadataRoute } from "next";
import { currentDealer } from "@/dealers";
import { siteUrl } from "@/dealers/format";
import { listVehicles } from "@/inventory/query";

/** The home page and this dealer's listed cars. Sold cars are left out: their pages end soon. */
export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  const dealer = await currentDealer();
  const vehicles = await listVehicles(dealer.slug, {});
  return [{ url: siteUrl(dealer) }, ...vehicles.map((v) => ({ url: siteUrl(dealer, `/cars/${v.slug}`) }))];
}
