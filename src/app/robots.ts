import type { MetadataRoute } from "next";
import { currentDealer } from "@/dealers";
import { siteUrl } from "@/dealers/format";

export default async function robots(): Promise<MetadataRoute.Robots> {
  const dealer = await currentDealer();
  return { rules: { userAgent: "*", allow: "/" }, sitemap: siteUrl(dealer, "/sitemap.xml") };
}
