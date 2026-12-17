import { beforeEach, describe, expect, test } from "vitest";
import { prisma } from "@/db/client";
import type { BodyType } from "@/generated/prisma/client";
import { countsByType, listVehicles } from "@/inventory/query";
import { matchesSearch } from "@/inventory/search";
import { resetDb } from "./helpers/db";

const SLUG = "aamotorpdx";
const civic = { year: 2020, make: "Honda", model: "Civic", trim: "EX" as string | null, bodyType: "CAR" as BodyType };
const f150 = { year: 2018, make: "Ford", model: "F-150", trim: "XLT SuperCrew", bodyType: "TRUCK" as BodyType };
const crv = { year: 2019, make: "Honda", model: "CR-V", trim: null, bodyType: "SUV" as BodyType };
const mazda = { year: 2013, make: "Mazda", model: "Mazda3", trim: "i Touring", bodyType: "CAR" as BodyType };
const silverado = { year: 2016, make: "Chevrolet", model: "Silverado 1500", trim: "LT", bodyType: "TRUCK" as BodyType };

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
    finds({ ...civic, make: "Volkswagen", model: "Golf", trim: null }, "vw", "VW golf");
    finds({ ...civic, make: "Mercedes-Benz", model: "C 300", trim: null }, "mercedes", "benz", "c300");
    misses(civic, "chevy");
  });
  test("words that say nothing about a car are passed over", () => {
    finds(civic, "used honda", "used cars", "pre-owned civic", "pre owned civic", "honda for sale", "Honda cars", "vehicles", "used");
    misses(civic, "used toyota", "ford for sale");
  });
  test("what kind of car it is", () => {
    finds(f150, "truck", "trucks", "ford pickup", "used ford trucks", "pick-up");
    finds(crv, "suv", "SUVs", "honda crossover");
    finds({ ...civic, model: "Odyssey", bodyType: "VAN" }, "van", "minivans", "honda van");
    finds(civic, "sedan", "coupe", "honda hatchback", "convertible", "wagons");
    misses(civic, "truck", "honda suv", "van");
    misses(f150, "ford sedan", "ford van");
  });
  test("DealerCenter's own body styles don't hide a car from such a word", () => {
    // "Passenger" and the like become "Other", and an Outback is filed as an SUV.
    finds({ ...f150, model: "Transit", trim: null, bodyType: "OTHER" }, "van", "transit van", "transit truck", "used ford vans");
    misses({ ...f150, model: "Transit", trim: null, bodyType: "OTHER" }, "honda van", "transit 250");
    finds({ ...crv, make: "Subaru", model: "Outback" }, "outback wagon", "wagon", "wagons", "suv");
    misses(crv, "sedan", "coupe", "honda hatchback");
  });
  test("minivan and pickup as two words", () => {
    const odyssey = { ...civic, model: "Odyssey", bodyType: "VAN" as BodyType };
    finds(odyssey, "mini van", "Mini Vans", "honda mini  van", "mini-van", "used mini van for sale");
    finds(f150, "pick up", "ford pick ups", "pick up truck", "PICK UP");
    misses(civic, "mini van", "pick up");
    // "mini" alone is the make.
    misses(odyssey, "mini", "mini cooper", "mini honda");
    misses(f150, "pick", "up");
    finds({ ...civic, make: "MINI", model: "Cooper" }, "mini", "mini cooper", "used mini");
  });
  test("such a word never hides a car that has it in its name", () => {
    finds({ ...civic, make: "Lincoln", model: "Town Car", trim: null }, "town car", "lincoln town car", "car");
    finds({ ...crv, make: "Mercedes-Benz", model: "GLE Coupe" }, "coupe", "gle coupe");
    finds({ ...f150, make: "Dodge", model: "Grand Caravan", trim: "SUV Wagon" }, "caravan", "suv", "wagon");
    finds({ ...civic, model: "Vantage" }, "van");
    finds({ ...civic, trim: "Sale Edition" }, "sale edition");
  });
  test("more than one of them", () => {
    finds(civic, "hondas", "civics", "Honda's", "used hondas for sale");
    finds(f150, "f150s", "fords");
    finds(silverado, "chevys");
    finds({ ...civic, make: "Lexus", model: "ES 350" }, "lexus", "es 350");
    misses({ ...civic, make: "Mercedes-Benz", model: "GL 450", trim: null }, "gls");
    misses(civic, "toyotas");
  });
  test("a Ram is also a Dodge, as it was until 2010", () => {
    const ram = { ...silverado, make: "RAM", model: "1500", trim: "Tradesman" };
    finds(ram, "dodge ram", "dodge ram 1500", "ram", "dodge 1500");
    finds({ ...ram, make: "Dodge", model: "Ram 1500" }, "dodge ram", "ram 1500");
    misses(silverado, "dodge");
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
  test("only words that say nothing about a car: all cars", async () => {
    expect(await vins({ q: "used cars for sale" })).toHaveLength(4);
    expect(await vins({ q: "used suvs" })).toEqual(["CRV"]);
  });
  test("the counts are of what it finds", async () => {
    expect(await countsByType(SLUG, "honda")).toEqual({ ALL: 3, CAR: 2, TRUCK: 0, SUV: 1, VAN: 0, OTHER: 0, SOLD: 1 });
    expect((await countsByType(SLUG)).ALL).toBe(4);
  });
});
