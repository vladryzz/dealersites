import { beforeEach, describe, expect, test } from "vitest";
import { prisma } from "@/db/client";
import { countsByType, getVehicle, listVehicles, similarVehicles, vehicleSlug } from "@/inventory/query";
import type { Prisma } from "@/generated/prisma/client";
import { resetDb } from "./helpers/db";

const SLUG = "aamotorpdx";
const daysAgo = (days: number) => new Date(Date.now() - days * 24 * 60 * 60 * 1000);

function add(vin: string, extra: Partial<Prisma.VehicleCreateInput> = {}) {
  return prisma.vehicle.create({
    data: {
      dealerSlug: SLUG,
      vin,
      stockNumber: "S1",
      year: 2020,
      make: "Honda",
      model: "Civic",
      price: 10000,
      mileage: 50000,
      bodyType: "CAR",
      ...extra,
    },
  });
}
const sold = (days: number) => ({ status: "SOLD" as const, soldAt: daysAgo(days) });
const vinsOf = (vehicles: { vin: string }[]) => vehicles.map((v) => v.vin);

beforeEach(() => resetDb());

describe("vehicleSlug", () => {
  test("is year, make, model and the last 6 of the VIN, lowercased and hyphenated", () => {
    expect(vehicleSlug({ year: 2019, make: "Land Rover", model: "Range Rover/Sport", vin: "SALWR2RV0KA123ABC" })).toBe(
      "2019-land-rover-range-rover-sport-123abc",
    );
  });

  test("drops accents and repeated separators", () => {
    expect(vehicleSlug({ year: 2012, make: "Citroën", model: " C4 -- X ", vin: "VINAAAAAAAA000001" })).toBe(
      "2012-citroen-c4-x-000001",
    );
  });
});

describe("listVehicles", () => {
  test("default list excludes SOLD", async () => {
    await add("VIN1");
    await add("VIN2", sold(1));
    expect(vinsOf(await listVehicles(SLUG, {}))).toEqual(["VIN1"]);
  });

  test("a body type list excludes other types and SOLD", async () => {
    await add("SUV1", { bodyType: "SUV" });
    await add("SUV2", { bodyType: "SUV", ...sold(1) });
    await add("CAR1");
    expect(vinsOf(await listVehicles(SLUG, { type: "SUV" }))).toEqual(["SUV1"]);
  });

  test("sort price ascending", async () => {
    await add("MID", { price: 200 });
    await add("HIGH", { price: 300 });
    await add("LOW", { price: 100 });
    expect(vinsOf(await listVehicles(SLUG, { sort: "price" }))).toEqual(["LOW", "MID", "HIGH"]);
  });

  test("call-for-price cars (price 0) sort last by price", async () => {
    await add("CALL", { price: 0 });
    await add("HIGH", { price: 300 });
    await add("LOW", { price: 100 });
    expect(vinsOf(await listVehicles(SLUG, { sort: "price" }))).toEqual(["LOW", "HIGH", "CALL"]);
  });

  test("sort miles ascending", async () => {
    await add("MID", { mileage: 200 });
    await add("HIGH", { mileage: 300 });
    await add("LOW", { mileage: 100 });
    expect(vinsOf(await listVehicles(SLUG, { sort: "miles" }))).toEqual(["LOW", "MID", "HIGH"]);
  });

  test("unknown mileage (0) sorts last by miles", async () => {
    await add("UNKNOWN", { mileage: 0 });
    await add("HIGH", { mileage: 300 });
    await add("LOW", { mileage: 100 });
    expect(vinsOf(await listVehicles(SLUG, { sort: "miles" }))).toEqual(["LOW", "HIGH", "UNKNOWN"]);
  });

  test("newest sorts by firstSeenAt desc and is the default", async () => {
    await add("OLD", { firstSeenAt: daysAgo(9) });
    await add("NEW", { firstSeenAt: daysAgo(1) });
    await add("MID", { firstSeenAt: daysAgo(5) });
    expect(vinsOf(await listVehicles(SLUG, { sort: "newest" }))).toEqual(["NEW", "MID", "OLD"]);
    expect(vinsOf(await listVehicles(SLUG, {}))).toEqual(["NEW", "MID", "OLD"]);
  });

  test("cars of one import come by model year, then by mileage, with an unknown one last", async () => {
    const firstSeenAt = daysAgo(2);
    await add("A", { firstSeenAt, year: 2015, mileage: 10 });
    await add("B", { firstSeenAt, year: 2021, mileage: 0 });
    await add("C", { firstSeenAt, year: 2021, mileage: 50_000 });
    await add("D", { firstSeenAt, year: 2021, mileage: 20_000 });
    await add("E", { firstSeenAt: daysAgo(1), year: 2001, mileage: 200_000 });
    expect(vinsOf(await listVehicles(SLUG, {}))).toEqual(["E", "D", "C", "B", "A"]);
  });

  test("equal prices fall back to newest first", async () => {
    await add("OLD", { firstSeenAt: daysAgo(9) });
    await add("NEW", { firstSeenAt: daysAgo(1) });
    expect(vinsOf(await listVehicles(SLUG, { sort: "price" }))).toEqual(["NEW", "OLD"]);
  });

  test("sold older than 14 days not in SOLD tab", async () => {
    await add("LISTED");
    await add("RECENT", sold(13.9));
    await add("STALE", sold(14.1));
    await add("UNDATED", { status: "SOLD", soldAt: null });
    expect(vinsOf(await listVehicles(SLUG, { type: "SOLD" }))).toEqual(["RECENT"]);
  });

  test("never returns another dealer's vehicles", async () => {
    await add("MINE");
    await add("THEIRS", { dealerSlug: "other" });
    expect(vinsOf(await listVehicles(SLUG, {}))).toEqual(["MINE"]);
  });
});

describe("countsByType", () => {
  test("counts listed cars by type and only recent sold cars", async () => {
    await add("A");
    await add("B", { bodyType: "TRUCK" });
    await add("C", { bodyType: "TRUCK" });
    await add("D", { bodyType: "SUV", ...sold(2) });
    await add("E", { bodyType: "SUV", ...sold(20) });
    await add("F", { dealerSlug: "other" });
    expect(await countsByType(SLUG)).toEqual({ ALL: 3, CAR: 1, TRUCK: 2, SUV: 0, VAN: 0, OTHER: 0, SOLD: 1 });
  });

  test("is all zeros for a dealer with no inventory", async () => {
    expect(await countsByType(SLUG)).toEqual({ ALL: 0, CAR: 0, TRUCK: 0, SUV: 0, VAN: 0, OTHER: 0, SOLD: 0 });
  });
});

describe("getVehicle", () => {
  test("finds a listed vehicle by its slug", async () => {
    const car = await add("VINAAAAAAAA000001");
    expect((await getVehicle(SLUG, vehicleSlug(car)))?.vin).toBe(car.vin);
  });

  test("getVehicle for another dealer's VIN returns null", async () => {
    const theirs = await add("VINAAAAAAAA000001", { dealerSlug: "other" });
    expect(await getVehicle(SLUG, vehicleSlug(theirs))).toBeNull();
  });

  test("a sold car is found for 14 days, then not", async () => {
    const recent = await add("VINAAAAAAAA000001", sold(13.9));
    const stale = await add("VINAAAAAAAA000002", sold(14.1));
    expect((await getVehicle(SLUG, vehicleSlug(recent)))?.vin).toBe(recent.vin);
    expect(await getVehicle(SLUG, vehicleSlug(stale))).toBeNull();
  });

  test("unknown and malformed slugs return null", async () => {
    await add("VINAAAAAAAA000001");
    for (const slug of ["", "-", "2020-honda-civic", "2020-honda-civic-999999", "2020-honda-civic-%%%%%%", "000001x"]) {
      expect(await getVehicle(SLUG, slug), slug).toBeNull();
    }
  });

  test("an old slug returns the one car with that VIN ending, carrying its current slug", async () => {
    await add("VINAAAAAAAA000001", { model: "Civic Sedan" });
    const found = await getVehicle(SLUG, "2020-honda-civic-000001");
    expect(found?.slug).toBe("2020-honda-civic-sedan-000001");
  });

  test("two different cars sharing the last 6 of the VIN each resolve to themselves", async () => {
    const civic = await add("VINAAAAAAAA000001");
    const tacoma = await add("VINBBBBBBBB000001", { make: "Toyota", model: "Tacoma" });
    expect((await getVehicle(SLUG, vehicleSlug(civic)))?.vin).toBe(civic.vin);
    expect((await getVehicle(SLUG, vehicleSlug(tacoma)))?.vin).toBe(tacoma.vin);
    // An old slug is ambiguous here, so it must not guess.
    expect(await getVehicle(SLUG, "2020-kia-soul-000001")).toBeNull();
  });

  test("cars whose whole slug would collide get distinct slugs that resolve to each car", async () => {
    await add("VINAAAAAAAA000001", { firstSeenAt: daysAgo(5) });
    await add("VINBBBBBBBB000001", { firstSeenAt: daysAgo(1), ...sold(1) });
    const [first] = await listVehicles(SLUG, {});
    const [second] = await listVehicles(SLUG, { type: "SOLD" });
    expect(first.slug).toBe("2020-honda-civic-000001");
    expect(second.slug).toBe("2020-honda-civic-vinbbbbbbbb000001");
    expect((await getVehicle(SLUG, first.slug))?.vin).toBe(first.vin);
    expect((await getVehicle(SLUG, second.slug))?.vin).toBe(second.vin);
  });
});

describe("similarVehicles", () => {
  test("returns the 3 listed cars of the same type nearest in price, nearest first", async () => {
    const asked = await add("ASKED", { price: 10000 });
    await add("FAR", { price: 30000 });
    await add("NEAR", { price: 10500 });
    await add("CHEAPER", { price: 8000 });
    await add("THIRD", { price: 13000 });
    expect(vinsOf(await similarVehicles(asked))).toEqual(["NEAR", "CHEAPER", "THIRD"]);
  });

  test("leaves out other types, sold cars, other dealers and the car itself", async () => {
    const asked = await add("ASKED", sold(1));
    await add("TRUCK", { bodyType: "TRUCK" });
    await add("SOLD", sold(1));
    await add("THEIRS", { dealerSlug: "other" });
    expect(await similarVehicles(asked)).toEqual([]);
    const listed = await add("LISTED");
    expect(await similarVehicles(listed)).toEqual([]);
    expect(vinsOf(await similarVehicles(asked))).toEqual(["LISTED"]);
  });

  test("a car without a price comes last", async () => {
    const asked = await add("ASKED", { price: 1000 });
    await add("CALL", { price: 0 });
    await add("FAR", { price: 90000 });
    expect(vinsOf(await similarVehicles(asked))).toEqual(["FAR", "CALL"]);
  });

  test("when the car itself has no price, the newest come first", async () => {
    const asked = await add("ASKED", { price: 0 });
    await add("OLD", { price: 100, firstSeenAt: daysAgo(9) });
    await add("NEW", { price: 90000, firstSeenAt: daysAgo(1) });
    expect(vinsOf(await similarVehicles(asked))).toEqual(["NEW", "OLD"]);
  });
});
