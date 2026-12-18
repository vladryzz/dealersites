import { siteUrl } from "@/dealers/format";
import type { DealerConfig } from "@/dealers/schema";
import { vehicleTitle } from "./format";
import type { PublicVehicle } from "./query";

type CarFields = Pick<
  PublicVehicle,
  | "slug" | "vin" | "year" | "make" | "model" | "trim" | "price" | "mileage" | "drivetrain" | "transmission"
  | "fuel" | "exteriorColor" | "description" | "photos" | "status"
>;

/** JSON for a script tag. Escaping <, > and & means feed text can never close the tag. */
export function serializeJsonLd(data: object): string {
  return JSON.stringify(data).replace(/[<>&]/g, (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, "0")}`);
}

/** schema.org Car. Unknown values are left out (undefined is dropped when serialized). */
export function carJsonLd(v: CarFields, dealer: DealerConfig) {
  const url = siteUrl(dealer, `/cars/${v.slug}`);
  return {
    "@context": "https://schema.org",
    "@type": "Car",
    name: vehicleTitle(v),
    url,
    vehicleIdentificationNumber: v.vin,
    vehicleModelDate: String(v.year),
    brand: { "@type": "Brand", name: v.make },
    model: v.model,
    vehicleConfiguration: v.trim ?? undefined,
    mileageFromOdometer:
      v.mileage > 0 ? { "@type": "QuantitativeValue", value: v.mileage, unitCode: "SMI" } : undefined,
    driveWheelConfiguration: v.drivetrain ?? undefined,
    vehicleTransmission: v.transmission ?? undefined,
    fuelType: v.fuel ?? undefined,
    color: v.exteriorColor ?? undefined,
    description: v.description ?? undefined,
    image: v.photos.length ? v.photos : undefined,
    offers:
      v.price > 0
        ? {
            "@type": "Offer",
            url,
            price: v.price,
            priceCurrency: "USD",
            availability: `https://schema.org/${v.status === "SOLD" ? "SoldOut" : "InStock"}`,
            seller: { "@type": "AutoDealer", name: dealer.name },
          }
        : undefined,
  };
}

/** schema.org ItemList: the cars on a page, in its order. */
export function carListJsonLd(vehicles: Pick<CarFields, "slug" | "year" | "make" | "model" | "trim">[], dealer: DealerConfig) {
  return {
    "@context": "https://schema.org",
    "@type": "ItemList",
    itemListElement: vehicles.map((v, i) => ({
      "@type": "ListItem",
      position: i + 1,
      url: siteUrl(dealer, `/cars/${v.slug}`),
      name: vehicleTitle(v),
    })),
  };
}

/**
 * schema.org AutoDealer, built only from the dealer's config. Without the rating: search engines ignore one that a
 * business gives out about itself.
 */
export function dealerJsonLd(dealer: DealerConfig) {
  return {
    "@context": "https://schema.org",
    "@type": "AutoDealer",
    name: dealer.name,
    url: siteUrl(dealer),
    telephone: dealer.phone,
    address: {
      "@type": "PostalAddress",
      streetAddress: dealer.address.street,
      addressLocality: dealer.address.city,
      addressRegion: dealer.address.state,
      postalCode: dealer.address.zip,
      addressCountry: "US",
    },
    geo: dealer.geo
      ? { "@type": "GeoCoordinates", latitude: dealer.geo.lat, longitude: dealer.geo.lng }
      : undefined,
    areaServed: [dealer.address, ...(dealer.nearby ?? [])].map(({ city, state }) => ({ "@type": "City", name: `${city}, ${state}` })),
    foundingDate: dealer.openedIn,
    sameAs: dealer.reviews ? [dealer.reviews.url] : undefined,
    openingHoursSpecification: dealer.hours
      .filter((h) => h.open && h.close)
      .map((h) => ({ "@type": "OpeningHoursSpecification", dayOfWeek: h.day, opens: h.open, closes: h.close })),
  };
}

/** schema.org FAQPage, from the same entries the page shows. */
export function faqJsonLd(faq: DealerConfig["faq"]) {
  return {
    "@context": "https://schema.org",
    "@type": "FAQPage",
    mainEntity: faq.map(({ q, a }) => ({
      "@type": "Question",
      name: q,
      acceptedAnswer: { "@type": "Answer", text: a },
    })),
  };
}
