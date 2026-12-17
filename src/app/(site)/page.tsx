import type { Metadata } from "next";
import { Hero } from "@/components/Hero";
import { InventoryGrid } from "@/components/InventoryGrid";
import { VisitBlock } from "@/components/VisitBlock";
import { currentDealer } from "@/dealers";
import { parseInventoryFilter } from "@/inventory/filters";
import { countsByType, listVehicles } from "@/inventory/query";

type Props = { searchParams: Promise<{ type?: string | string[]; sort?: string | string[] }> };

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
    countsByType(dealer.slug),
  ]);
  return (
    <>
      <Hero dealer={dealer} vehicle={newest.find((v) => v.photos.length > 0)} listedCount={counts.ALL} />
      <InventoryGrid dealer={dealer} vehicles={vehicles} counts={counts} filter={filter} />
      <VisitBlock dealer={dealer} />
    </>
  );
}
