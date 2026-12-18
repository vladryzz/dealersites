import type { Metadata } from "next";
import { BrowseLinks } from "@/components/BrowseLinks";
import { Hero } from "@/components/Hero";
import { HomeQuestions } from "@/components/HomeQuestions";
import { InventoryGrid } from "@/components/InventoryGrid";
import { JsonLd } from "@/components/JsonLd";
import { NextSteps } from "@/components/NextSteps";
import { Proof } from "@/components/Proof";
import { Rise } from "@/components/Rise";
import { VisitBlock } from "@/components/VisitBlock";
import { currentDealer } from "@/dealers";
import { chooseHero } from "@/dealers/hero";
import { chooseProof } from "@/dealers/proof";
import { parseInventoryFilter } from "@/inventory/filters";
import { carListJsonLd } from "@/inventory/json-ld";
import { countsByType, listVehicles } from "@/inventory/query";

type Props = { searchParams: Promise<{ type?: string | string[]; sort?: string | string[]; q?: string | string[] }> };

export async function generateMetadata(): Promise<Metadata> {
  const { name, phone, address, nearby = [] } = await currentDealer();
  const title = `Used cars in ${address.city}, ${address.state}`;
  const others = nearby.map(({ city, state }) => `${city}, ${state}`).join(" and ");
  return {
    title: others ? `${title}, serving ${others}` : title,
    description: `Used cars, trucks and SUVs at ${name}, a dealership at ${address.street} in ${address.city}, ${address.state}${others ? `, serving ${others}` : ""}. See what is for sale, or call ${phone}.`,
    alternates: { canonical: "/" }, // filtered and sorted views are the same page to search engines
  };
}

export default async function HomePage({ searchParams }: Props) {
  const dealer = await currentDealer();
  const filter = parseInventoryFilter(await searchParams);
  const [newest, vehicles, counts, allCounts] = await Promise.all([
    listVehicles(dealer.slug, { sort: "newest" }),
    listVehicles(dealer.slug, filter),
    countsByType(dealer.slug, filter.q),
    countsByType(dealer.slug),
  ]);
  const proof = chooseProof(dealer);
  const media = chooseHero(dealer, newest);
  return (
    <>
      <Hero dealer={dealer} media={media} filter={filter} />
      <InventoryGrid dealer={dealer} vehicles={vehicles} counts={counts} listedCount={newest.length} filter={filter} />
      {proof && <Proof proof={proof} />}
      <Rise>
        <NextSteps />
      </Rise>
      <Rise>
        <HomeQuestions dealer={dealer} />
      </Rise>
      <BrowseLinks dealer={dealer} counts={allCounts} />
      <Rise>
        <VisitBlock dealer={dealer} className={`pt-14 lg:pt-18 ${media.credit ? "pb-10" : "pb-22"}`} />
      </Rise>
      {media.credit && <p className="mx-auto max-w-7xl px-5 pb-10 text-sm text-ink-2 sm:px-8">{media.credit}</p>}
      {newest.length > 0 && <JsonLd data={carListJsonLd(newest, dealer)} />}
    </>
  );
}
