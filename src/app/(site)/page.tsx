import type { Metadata } from "next";
import { Hero } from "@/components/Hero";
import { InventoryGrid } from "@/components/InventoryGrid";
import { NextSteps } from "@/components/NextSteps";
import { VisitBlock } from "@/components/VisitBlock";
import { currentDealer } from "@/dealers";
import { chooseHero } from "@/dealers/hero";
import { parseInventoryFilter } from "@/inventory/filters";
import { countsByType, listVehicles } from "@/inventory/query";

type Props = { searchParams: Promise<{ type?: string | string[]; sort?: string | string[]; q?: string | string[] }> };

export async function generateMetadata(): Promise<Metadata> {
  const { name, phone, tagline, address } = await currentDealer();
  const title = `Used cars, trucks and SUVs in ${address.city}, ${address.state}`;
  return {
    title,
    description: `${title}, at ${name}. ${tagline} Call ${phone}.`,
    alternates: { canonical: "/" }, // filtered and sorted views are the same page to search engines
  };
}

export default async function HomePage({ searchParams }: Props) {
  const dealer = await currentDealer();
  const filter = parseInventoryFilter(await searchParams);
  const [newest, vehicles, counts] = await Promise.all([
    listVehicles(dealer.slug, { sort: "newest" }),
    listVehicles(dealer.slug, filter),
    countsByType(dealer.slug, filter.q),
  ]);
  const media = chooseHero(dealer, newest);
  return (
    <>
      <Hero dealer={dealer} media={media} filter={filter} />
      <InventoryGrid dealer={dealer} vehicles={vehicles} counts={counts} listedCount={newest.length} filter={filter} />
      <NextSteps />
      <VisitBlock dealer={dealer} className={`pt-6 ${media.credit ? "pb-10" : "pb-22"}`} />
      {media.credit && <p className="mx-auto max-w-7xl px-5 pb-10 text-sm text-ink-2 sm:px-8">{media.credit}</p>}
    </>
  );
}
