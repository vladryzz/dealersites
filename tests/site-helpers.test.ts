import { describe, expect, test } from "vitest";
import { getDealer } from "@/dealers";
import { accentTheme, contrast, directionsHref, groupHours, hoursText, initials, siteUrl, telHref } from "@/dealers/format";
import { carHref, inventoryHref, parseInventoryFilter } from "@/inventory/filters";
import { formatMiles, formatPrice, vehicleTitle } from "@/inventory/format";
import { carJsonLd, dealerJsonLd, faqJsonLd, serializeJsonLd } from "@/inventory/json-ld";

const dealer = getDealer("aamotorpdx");
const vehicle = {
  slug: "2020-honda-civic-000001",
  vin: "VINAAAAAAAA000001",
  year: 2020,
  make: "Honda",
  model: "Civic",
  trim: "EX" as string | null,
  price: 18500,
  mileage: 42100,
  drivetrain: "FWD" as string | null,
  transmission: null as string | null,
  fuel: null as string | null,
  exteriorColor: "Silver" as string | null,
  description: null as string | null,
  photos: ["https://a.example.com/1.jpg"],
  status: "LISTED" as "LISTED" | "SOLD",
};

describe("parseInventoryFilter", () => {
  test("reads valid values", () => {
    expect(parseInventoryFilter({ type: "suv", sort: "price" })).toEqual({ type: "SUV", sort: "price" });
    expect(parseInventoryFilter({ type: "SOLD", sort: "miles" })).toEqual({ type: "SOLD", sort: "miles" });
  });

  test("missing, unknown, repeated and prototype-named values fall back to the defaults", () => {
    const defaults = { type: undefined, sort: "newest" };
    expect(parseInventoryFilter({})).toEqual(defaults);
    expect(parseInventoryFilter({ type: "boat", sort: "cheapest" })).toEqual(defaults);
    expect(parseInventoryFilter({ type: ["suv", "car"], sort: ["price", "miles"] })).toEqual(defaults);
    expect(parseInventoryFilter({ type: "constructor", sort: "__proto__" })).toEqual(defaults);
  });

  test("inventoryHref keeps the filter in the URL and leaves defaults out", () => {
    expect(inventoryHref({ sort: "newest" })).toBe("/#cars");
    expect(inventoryHref({ type: "SUV", sort: "newest" })).toBe("/?type=suv#cars");
    expect(inventoryHref({ type: "SOLD", sort: "price" })).toBe("/?type=sold&sort=price#cars");
  });

  test("a car's address keeps the filter of its list, and leaves defaults out", () => {
    expect(carHref("2020-honda-civic-000001", { sort: "newest" })).toBe("/cars/2020-honda-civic-000001");
    expect(carHref("2020-honda-civic-000001", { type: "SUV", sort: "price" })).toBe("/cars/2020-honda-civic-000001?type=suv&sort=price");
  });
});

describe("vehicle text", () => {
  test("formats price and mileage, and returns null when unknown", () => {
    expect(formatPrice(18500)).toBe("$18,500");
    expect(formatPrice(0)).toBeNull();
    expect(formatMiles(42100)).toBe("42,100 miles");
    expect(formatMiles(1)).toBe("1 mile");
    expect(formatMiles(0)).toBeNull();
  });

  test("title includes the trim only when there is one", () => {
    expect(vehicleTitle(vehicle)).toBe("2020 Honda Civic EX");
    expect(vehicleTitle({ ...vehicle, trim: null })).toBe("2020 Honda Civic");
  });
});

describe("dealer text", () => {
  test("phone link", () => {
    expect(telHref("(503) 386-2867")).toBe("tel:+15033862867");
    expect(telHref("+1 503-386-2867")).toBe("tel:+15033862867");
  });

  test("initials for the tab's icon", () => {
    expect(["A&A MOTOR PDX", "Test Motors", "José's Cars", "Wheels", "dealer portal"].map(initials)).toEqual(["AA", "TM", "JS", "W", "DP"]);
  });

  test("groups consecutive days that share the same hours", () => {
    expect(groupHours(dealer.hours)).toEqual([
      { days: "Monday to Friday", hours: "10 AM to 6 PM" },
      { days: "Saturday", hours: "10 AM to 3 PM" },
      { days: "Sunday", hours: "Closed" },
    ]);
    expect(groupHours([{ day: "Monday", open: "09:30", close: "12:00" }])).toEqual([
      { days: "Monday", hours: "9:30 AM to 12 PM" },
    ]);
  });

  test("hours as one line of text", () => {
    expect(hoursText(dealer.hours)).toBe("Monday to Friday 10 AM to 6 PM, Saturday 10 AM to 3 PM, Sunday closed");
  });

  test("directions link searches for the address, encoded", () => {
    const { address } = dealer;
    expect(directionsHref(dealer)).toBe("https://maps.google.com/?q=5713%20SE%2082nd%20Ave%2C%20Portland%2C%20OR%2097266");
    expect(directionsHref({ ...dealer, address: { ...address, street: "1 A&B St #2" } })).toBe(
      "https://maps.google.com/?q=1%20A%26B%20St%20%232%2C%20Portland%2C%20OR%2097266",
    );
  });

  test("an accent that is already readable is used as configured", () => {
    expect(accentTheme("#e8590c")).toEqual({
      light: { fill: "#e8590c", ink: "#1d1b17" },
      dark: { fill: "#e8590c", ink: "#1d1b17" },
    });
    expect(accentTheme("#1f3a5f").light).toEqual({ fill: "#1f3a5f", ink: "#ffffff" });
  });

  test("any accent gets AA text in both themes and stands out from the dark ground", () => {
    for (const r of ["00", "33", "66", "99", "cc", "ff"])
      for (const g of ["00", "33", "66", "99", "cc", "ff"])
        for (const b of ["00", "33", "66", "99", "cc", "ff"]) {
          const accent = `#${r}${g}${b}`;
          const { light, dark } = accentTheme(accent);
          expect(contrast(light.fill, light.ink), `${accent} light`).toBeGreaterThanOrEqual(4.5);
          expect(contrast(dark.fill, dark.ink), `${accent} dark`).toBeGreaterThanOrEqual(4.5);
          expect(contrast(dark.fill, "#1c1b18"), `${accent} on dark`).toBeGreaterThanOrEqual(4.5);
        }
  });

  test("site URL uses the dealer's own domain", () => {
    expect(siteUrl(dealer, "/cars/x")).toBe("https://www.aamotorpdx.com/cars/x");
  });
});

describe("JSON-LD", () => {
  test("vehicle text cannot close the script tag", () => {
    const description = '</script><script>alert("x")</script><!-- & ';
    const out = serializeJsonLd(carJsonLd({ ...vehicle, description }, dealer));
    expect(out).not.toMatch(/[<>&]/);
    expect(JSON.parse(out).description).toBe(description);
  });

  test("describes a listed car with its price", () => {
    expect(carJsonLd(vehicle, dealer)).toMatchObject({
      "@type": "Car",
      name: "2020 Honda Civic EX",
      url: "https://www.aamotorpdx.com/cars/2020-honda-civic-000001",
      vehicleIdentificationNumber: vehicle.vin,
      mileageFromOdometer: { value: 42100, unitCode: "SMI" },
      offers: { price: 18500, priceCurrency: "USD", availability: "https://schema.org/InStock" },
    });
  });

  test("marks a sold car sold out, and omits unknown price and mileage", () => {
    expect(carJsonLd({ ...vehicle, status: "SOLD" }, dealer).offers).toMatchObject({
      availability: "https://schema.org/SoldOut",
    });
    const unknown = serializeJsonLd(carJsonLd({ ...vehicle, price: 0, mileage: 0 }, dealer));
    expect(unknown).not.toMatch(/price|mileage/i);
  });

  test("dealer entry holds only config facts and open days", () => {
    const entry = dealerJsonLd(dealer);
    expect(entry).toMatchObject({ "@type": "AutoDealer", name: dealer.name, telephone: dealer.phone });
    expect(entry.openingHoursSpecification).toHaveLength(6);
  });

  test("FAQ entry holds every configured question and its answer", () => {
    expect(faqJsonLd([{ q: "Open?", a: "Yes </script>" }, { q: "Where?", a: "Here" }])).toEqual({
      "@context": "https://schema.org",
      "@type": "FAQPage",
      mainEntity: [
        { "@type": "Question", name: "Open?", acceptedAnswer: { "@type": "Answer", text: "Yes </script>" } },
        { "@type": "Question", name: "Where?", acceptedAnswer: { "@type": "Answer", text: "Here" } },
      ],
    });
  });
});
