import { beforeEach, describe, expect, test } from "vitest";
import { prisma } from "@/db/client";
import { countsByType, listVehicles } from "@/inventory/query";
import { matchesSearch } from "@/inventory/search";
import { resetDb } from "./helpers/db";

const SLUG = "aamotorpdx";
const civic = { year: 2020, make: "Honda", model: "Civic", trim: "EX" as string | null };
const f150 = { year: 2018, make: "Ford", model: "F-150", trim: "XLT SuperCrew" };
const crv = { year: 2019, make: "Honda", model: "CR-V", trim: null };
const mazda = { year: 2013, make: "Mazda", model: "Mazda3", trim: "i Touring" };
const silverado = { year: 2016, make: "Chevrolet", model: "Silverado 1500", trim: "LT" };

describe("matchesSearch", () => {
  const finds = (car: typeof civic, ...searches: string[]) => {
    for (const q of searches) expect(matchesSearch(car, q), `"${q}" finds ${car.model}`).toBe(true);
  };
  const misses = (car: typeof civic, ...searches: string[]) => {
    for (const q of searches) expect(matchesSearch(car, q), `"${q}" does not find ${car.model}`).toBe(false);
  };

  test("make, model, trim or year, in any case, also only the start of a word", () => {
    finds(civic, "honda", "CIVIC", "ex", "2020", "civ");
    misses(civic, "toyota", "accord", "lx", "2019");
    misses(crv, "ex"); // it has no trim
  });
  test("every word must match, in any order", () => {
    finds(civic, "honda civic", "civic honda 2020", "2020 Honda Civic EX");
    misses(civic, "honda accord", "2019 civic");
  });
  test("a word starts where a word of the car starts", () => {
    misses(civic, "onda", "020", "vic");
    misses(mazda, "13");
  });
  test("with or without hyphens and spaces", () => {
    finds(f150, "f-150", "f150", "f 150", "F–150", "150", "ford f150");
    finds(crv, "cr-v", "crv", "cr v", "honda crv");
    finds(mazda, "mazda3", "mazda 3", "Mazda-3");
    finds({ ...mazda, model: "3" }, "mazda3", "mazda 3");
  });
  test("the short names people use for makes", () => {
    finds(silverado, "chevy", "chevy silverado", "Chev");
    finds({ year: 2017, make: "Volkswagen", model: "Golf", trim: null }, "vw", "VW golf");
    finds({ year: 2017, make: "Mercedes-Benz", model: "C 300", trim: null }, "mercedes", "benz", "c300");
    misses(civic, "chevy");
  });
  test("accents don't matter, and odd characters do no harm", () => {
    finds({ ...civic, make: "Citroën" }, "citroen", "CITROËN");
    finds({ ...civic, make: "Citroen" }, "citroën");
    finds(civic, "honda, civic", "“civic”", "civic!", "honda & civic", " honda   civic ");
    misses(civic, "%", "???", "_", "\\", ".*", "('", "🚗", "хонда", "<script>", "constructor", "__proto__");
  });
});

describe("a search together with type and sort", () => {
  beforeEach(async () => {
    await resetDb();
    const add = (vin: string, car: object) =>
      prisma.vehicle.create({ data: { dealerSlug: SLUG, vin, stockNumber: "", ...civic, price: 10_000, mileage: 1, bodyType: "CAR", ...car } });
    await add("CIVIC", { price: 300 });
    await add("ACCORD", { model: "Accord", price: 100 });
    await add("CRV", { model: "CR-V", bodyType: "SUV", price: 200 });
    await add("GOLF", { make: "Volkswagen", model: "Golf" });
    await add("SOLD", { model: "Fit", status: "SOLD", soldAt: new Date() });
    await add("THEIRS", { dealerSlug: "other" });
  });
  const vins = async (filter: Parameters<typeof listVehicles>[1]) => (await listVehicles(SLUG, filter)).map(({ vin }) => vin);

  test("narrows the list, which keeps its order", async () => {
    expect(await vins({ q: "honda", sort: "price" })).toEqual(["ACCORD", "CRV", "CIVIC"]);
    expect(await vins({ q: "honda", type: "CAR", sort: "price" })).toEqual(["ACCORD", "CIVIC"]);
    expect(await vins({ q: "honda", type: "SOLD" })).toEqual(["SOLD"]);
    expect(await vins({ q: "tesla" })).toEqual([]);
  });
  test("the counts are of what it finds", async () => {
    expect(await countsByType(SLUG, "honda")).toEqual({ ALL: 3, CAR: 2, TRUCK: 0, SUV: 1, VAN: 0, OTHER: 0, SOLD: 1 });
    expect((await countsByType(SLUG)).ALL).toBe(4);
  });
});
