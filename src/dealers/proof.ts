import { mayShowSamples } from "./samples";
import type { DealerConfig } from "./schema";

export type Figure = { value: number; suffix?: string; label: string };
type Reviews = NonNullable<DealerConfig["reviews"]>;

/** What speaks for a dealer on the home page. `isSample`: made up, and the page says so. */
export type Proof = { figures: Figure[]; reviews?: Reviews; isSample: boolean };

/** Whole years since the month the dealer opened ("2015-06"), by the dealer's clock. */
export function yearsOpen(openedIn: string, timeZone: string, now = new Date()): number {
  const parts = new Intl.DateTimeFormat("en-US", { timeZone, year: "numeric", month: "numeric" }).formatToParts(now);
  const part = (type: string) => Number(parts.find((p) => p.type === type)!.value);
  const [year, month] = openedIn.split("-").map(Number);
  return part("year") - year - (part("month") < month ? 1 : 0);
}

const SAMPLE: Proof = {
  figures: [
    { value: 12, label: "Years in business" },
    { value: 1850, suffix: "+", label: "Cars sold" },
  ],
  reviews: {
    url: "https://www.google.com/maps",
    rating: { value: 4.5, count: 67, asOf: "2026-12" },
    picks: [
      { text: "Sample review. A customer's own words about buying a car go here, as short or as long as they wrote them.", author: "Sample customer", when: "2026-11" },
      { text: "Sample review. This one is about trading in an old car and driving home in another.", author: "Sample customer", when: "2026-09" },
      { text: "Sample review. A third one, about a question that got a straight answer.", author: "Sample customer", when: "2026-08" },
    ],
  },
  isSample: true,
};

/** Only what the dealer has confirmed, or null. With SAMPLE_PROOF, a test copy shows samples while there is nothing at all. */
export function chooseProof(
  { openedIn, carsSold, reviews, timeZone }: Pick<DealerConfig, "openedIn" | "carsSold" | "reviews" | "timeZone">,
  now = new Date(),
): Proof | null {
  const years = openedIn ? yearsOpen(openedIn, timeZone, now) : 0;
  const figures: Figure[] = [
    ...(years > 0 ? [{ value: years, label: years === 1 ? "Year in business" : "Years in business" }] : []),
    ...(carsSold ? [{ value: carsSold, suffix: "+", label: "Cars sold" }] : []),
  ];
  if (figures.length > 0 || reviews) return { figures, ...(reviews && { reviews }), isSample: false };
  return process.env.SAMPLE_PROOF === "1" && mayShowSamples() ? SAMPLE : null;
}
