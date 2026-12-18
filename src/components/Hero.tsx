import type { DealerConfig } from "@/dealers";
import type { HeroMedia } from "@/dealers/hero";
import type { InventoryFilter } from "@/inventory/filters";
import { HeroStage } from "./HeroStage";
import { SearchForm } from "./SearchForm";

/** Headline, slogan and search on a video or photo as wide as the window, or on black. */
export function Hero({ dealer, media, filter }: { dealer: DealerConfig; media: HeroMedia; filter: InventoryFilter }) {
  const { city } = dealer.address;
  // "Charlottesville" is wider than a phone in the size that "Portland" gets.
  const isLong = city.split(/\s/).some((word) => word.length > 10);
  return (
    <HeroStage still={media.still} video={media.video}>
      <h1
        className={`hero-in self-end leading-none font-semibold tracking-[-0.035em] text-balance wrap-anywhere sm:col-span-2 sm:max-w-[820px] sm:text-[4.25rem] lg:text-[5.25rem] ${isLong ? "text-[2.25rem] short:text-[2.25rem]" : "text-[3.125rem] short:text-[3.125rem]"}`}
      >
        Used cars in {city}
      </h1>
      <p className="hero-in col-span-2 mt-4 [--hero-delay:90ms] text-lg text-pretty short:mt-2">{dealer.tagline}</p>
      <SearchForm filter={filter} className="hero-in [--hero-delay:180ms] max-sm:col-span-2 mt-6 w-full sm:mt-8 short:mt-4 sm:max-w-[620px]" />
    </HeroStage>
  );
}
