import { afterEach, describe, expect, test, vi } from "vitest";
import { getDealer } from "@/dealers";
import { aamotorpdx } from "@/dealers/aamotorpdx";
import { withFacts } from "@/dealers/format";
import { chooseProof, yearsOpen } from "@/dealers/proof";
import { DealerConfigSchema, type DealerConfig } from "@/dealers/schema";
import { carListJsonLd, dealerJsonLd } from "@/inventory/json-ld";
import { landingPaths, typePage } from "@/inventory/landing";

afterEach(() => vi.unstubAllEnvs());

const TZ = "America/Los_Angeles";
const reviews: NonNullable<DealerConfig["reviews"]> = {
  url: "https://maps.app.goo.gl/example",
  rating: { value: 4.5, count: 67, asOf: "2026-12" },
  picks: [{ text: "Fair price.", author: "Pat R.", when: "2026-10" }],
};
const parse = (more: object) => DealerConfigSchema.parse({ ...aamotorpdx, ...more });
const plain: DealerConfig = { ...aamotorpdx, openedIn: undefined, carsSold: undefined, reviews: undefined };

describe("years in business", () => {
  test("only whole years count, by the dealer's clock", () => {
    expect(yearsOpen("2015-06", TZ, new Date("2026-05-20T12:00:00Z"))).toBe(10);
    expect(yearsOpen("2015-06", TZ, new Date("2026-06-01T05:00:00Z"))).toBe(10); // still May in Portland
    expect(yearsOpen("2015-06", TZ, new Date("2026-06-01T12:00:00Z"))).toBe(11);
  });
  test("a dealer in its first year shows no number", () => {
    expect(chooseProof({ ...plain, openedIn: "2026-06" }, new Date("2026-12-16T20:00:00Z"))).toBeNull();
  });
});

describe("what speaks for a dealer", () => {
  test("is nothing until the dealer has confirmed something", () => expect(chooseProof(plain)).toBeNull());
  test("each part stands alone", () => {
    expect(chooseProof({ ...plain, carsSold: 1200 })).toEqual({ figures: [{ value: 1200, suffix: "+", label: "Cars sold" }], isSample: false });
    expect(chooseProof({ ...plain, reviews })).toEqual({ figures: [], reviews, isSample: false });
  });
  test("samples are marked, stand in only for what is missing altogether, and never reach production", () => {
    vi.stubEnv("SAMPLE_PROOF", "1");
    expect(chooseProof(plain)?.isSample).toBe(true);
    expect(chooseProof({ ...plain, carsSold: 1200 })).toMatchObject({ figures: [{ value: 1200 }], isSample: false });
    vi.stubEnv("NODE_ENV", "production");
    expect(chooseProof(plain)).toBeNull();
    vi.stubEnv("E2E_BUILD", "1");
    expect(chooseProof(plain)?.isSample).toBe(true);
    vi.stubEnv("VERCEL", "1");
    expect(chooseProof(plain)).toBeNull();
  });
});

describe("the settings", () => {
  test("take real values", () => {
    expect(() => parse({ openedIn: "2015-06", carsSold: 1200, reviews })).not.toThrow();
  });
  test("refuse what can't be true or can't be checked", () => {
    for (const openedIn of ["2015", "2015-13", "June 2015", "2999-01"]) expect(() => parse({ openedIn }), openedIn).toThrow(/openedIn/);
    for (const carsSold of [0, -1, 1.5]) expect(() => parse({ carsSold })).toThrow(/carsSold/);
    for (const url of [undefined, "", "http://example.com/x", "javascript:alert(1)"]) expect(() => parse({ reviews: { ...reviews, url } })).toThrow(/url/);
    expect(() => parse({ reviews: { ...reviews, picks: [] } })).toThrow(/picks/);
    expect(() => parse({ reviews: { ...reviews, rating: { value: 5.1, count: 3, asOf: "2026-12" } } })).toThrow(/value/);
  });
  test("a nearby city needs an address of its own", () => {
    const [vancouver] = aamotorpdx.nearby!;
    expect(() => parse({ nearby: [vancouver, vancouver] })).toThrow(/nearby/);
    expect(() => parse({ nearby: [{ ...vancouver, slug: "trucks" }] })).toThrow(/nearby/);
    expect(() => parse({ nearby: [{ ...vancouver, way: "Call {number}" }] })).toThrow(/\{number\}/);
    expect(withFacts({ ...aamotorpdx, nearby: [{ ...vancouver, way: "To {address}" }] }).nearby![0].way).toBe("To 5713 SE 82nd Ave, Portland, OR 97266");
  });
});

describe("pages for types and nearby cities", () => {
  const none = { ALL: 0, CAR: 0, TRUCK: 0, SUV: 0, VAN: 0, OTHER: 0, SOLD: 0 };
  test("only types in stock are offered, and every nearby city", () => {
    const { nearby } = getDealer("aamotorpdx");
    expect(landingPaths({ nearby }, { ...none, ALL: 2, TRUCK: 2 })).toEqual(["/used-cars/trucks", "/used-cars/vancouver-wa"]);
    expect(landingPaths({ nearby: undefined }, none)).toEqual([]);
  });
  test("a type is found by its address", () => {
    expect(typePage("suvs")?.type).toBe("SUV");
    expect(typePage("boats")).toBeUndefined();
  });
});

describe("labels for search engines", () => {
  test("the dealer's entry names the area and, once known, the opening month and the profile, but never a rating", () => {
    const dealer = getDealer("aamotorpdx");
    expect(dealerJsonLd(dealer).areaServed).toEqual([
      { "@type": "City", name: "Portland, OR" },
      { "@type": "City", name: "Vancouver, WA" },
    ]);
    const entry = dealerJsonLd({ ...dealer, openedIn: "2015-06", reviews });
    expect(entry).toMatchObject({ foundingDate: "2015-06", sameAs: [reviews.url] });
    expect(JSON.stringify(entry)).not.toMatch(/rating|"review"/i);
  });
  test("a list names each car's page in its order", () => {
    const list = carListJsonLd([{ slug: "b", year: 2020, make: "Honda", model: "Civic", trim: null }], getDealer("aamotorpdx"));
    expect(list.itemListElement).toEqual([
      { "@type": "ListItem", position: 1, url: "https://www.aamotorpdx.com/cars/b", name: "2020 Honda Civic" },
    ]);
  });
});
