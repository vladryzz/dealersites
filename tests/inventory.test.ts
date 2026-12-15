import { readFileSync } from "node:fs";
import path from "node:path";
import { beforeEach, describe, expect, test } from "vitest";
import { prisma } from "@/db/client";
import { getDealer } from "@/dealers";
import { mapBodyType, parseFeed, type VehicleInput } from "@/inventory/feed";
import { importInventory } from "@/inventory/import";
import { resetDb } from "./helpers/db";

const SLUG = "aamotorpdx";
const fieldMap = getDealer(SLUG).dealercenter.fieldMap;
const sample = readFileSync(path.join(import.meta.dirname, "fixtures/dealercenter-sample.csv"), "utf8");

const HEADER = "VIN,StockNumber,Year,Make,Model,Trim,Price,Mileage,BodyStyle,Drivetrain,Transmission,FuelType,ExteriorColor,Description,PhotoURLs";
const csvRow = (o: { vin?: string; year?: string; make?: string; model?: string; price?: string; photos?: string } = {}) =>
  [
    o.vin ?? "VINAAAAAAAAAAAAA1",
    "S1",
    o.year ?? "2020",
    o.make ?? "Honda",
    o.model ?? "Civic",
    "",
    o.price ?? "10000",
    "5000",
    "Sedan",
    "",
    "",
    "",
    "",
    "",
    o.photos ?? "",
  ].join(",");
const csv = (...rows: string[]) => [HEADER, ...rows].join("\n");

function vehicle(vin: string, extra: Partial<VehicleInput> = {}): VehicleInput {
  return {
    vin,
    stockNumber: "S1",
    year: 2020,
    make: "Honda",
    model: "Civic",
    trim: null,
    price: 10000,
    mileage: 5000,
    bodyType: "CAR",
    drivetrain: null,
    transmission: null,
    fuel: null,
    exteriorColor: null,
    description: null,
    photos: [],
    ...extra,
  };
}
const vins = (n: number) => Array.from({ length: n }, (_, i) => `VIN${String(i + 1).padStart(14, "0")}`);

describe("parseFeed", () => {
  test("parses sample feed into 12 vehicles", () => {
    const { rows, skipped } = parseFeed(sample, fieldMap);
    expect(skipped).toEqual([]);
    expect(rows).toHaveLength(12);
    expect(rows[0].price).toBe(18500);
    expect(rows[0].mileage).toBe(42100);
    expect(Array.isArray(rows[0].photos)).toBe(true);
    expect(rows[0].photos).toHaveLength(3);
    expect(rows[0]).toMatchObject({ year: 2020, make: "Honda", bodyType: "CAR", trim: "EX" });
    expect(rows[2].description).toBe('Third row, "loaded".');
  });

  test("skips row with missing VIN, keeps the rest", () => {
    const { rows, skipped } = parseFeed(csv(csvRow({ vin: "" }), csvRow({ vin: "VINBBBBBBBBBBBBB2" })), fieldMap);
    expect(rows.map((r) => r.vin)).toEqual(["VINBBBBBBBBBBBBB2"]);
    expect(skipped).toHaveLength(1);
    expect(skipped[0].reason).toBe("missing VIN");
    expect(skipped[0].line).toBe(2);
    expect(skipped[0].vin).toBeUndefined();
  });

  test("missing, zero or unparseable price imports with price 0", () => {
    const { rows, skipped } = parseFeed(
      csv(
        csvRow({ vin: "VINAAAAAAAAAAAAA1", price: "" }),
        csvRow({ vin: "VINAAAAAAAAAAAAA2", price: "0" }),
        csvRow({ vin: "VINAAAAAAAAAAAAA3", price: "call us" }),
        csvRow({ vin: "VINAAAAAAAAAAAAA4", price: '"$12,500.60"' }),
      ),
      fieldMap,
    );
    expect(skipped).toEqual([]);
    expect(rows.map((r) => r.price)).toEqual([0, 0, 0, 12501]);
  });

  test("a row skipped for another reason carries its VIN", () => {
    const { rows, skipped } = parseFeed(
      csv(csvRow({ vin: "VINAAAAAAAAAAAAA1", year: "soon" }), csvRow({ vin: "VINAAAAAAAAAAAAA2", make: "" })),
      fieldMap,
    );
    expect(rows).toEqual([]);
    expect(skipped.map((s) => [s.reason, s.vin])).toEqual([
      ["invalid year", "VINAAAAAAAAAAAAA1"],
      ["missing make", "VINAAAAAAAAAAAAA2"],
    ]);
  });

  test("normalizes VINs; a duplicate keeps the last row and reports the other as skipped", () => {
    const { rows, skipped } = parseFeed(
      csv(csvRow({ vin: " vinaaaaaaaaaaaaa1 ", price: "100" }), csvRow({ vin: "VINAAAAAAAAAAAAA1", price: "200" })),
      fieldMap,
    );
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ vin: "VINAAAAAAAAAAAAA1", price: 200 });
    expect(skipped).toEqual([{ line: 2, reason: "duplicate VIN (later row used)", vin: "VINAAAAAAAAAAAAA1" }]);
  });

  test("keeps only http and https photo URLs", () => {
    const { rows } = parseFeed(
      csv(
        csvRow({
          photos: "https://a.example.com/1.jpg| http://a.example.com/2.jpg |javascript:alert(1)|ftp://x/y.jpg|/relative.jpg|data:image/png;base64,AAAA|not a url",
        }),
      ),
      fieldMap,
    );
    expect(rows[0].photos).toEqual(["https://a.example.com/1.jpg", "http://a.example.com/2.jpg"]);
  });

  test("rejects a feed whose header lacks a required column", () => {
    const noPrice = HEADER.replace(",Price", "") + "\n";
    expect(() => parseFeed(noPrice, fieldMap)).toThrow(/Price/);
    expect(() => parseFeed(HEADER.replace("VIN,", "") + "\n", fieldMap)).toThrow(/VIN/);
  });

  test("rejects a field map that does not name a required field", () => {
    expect(() => parseFeed(csv(csvRow()), { vin: "VIN" })).toThrow(/year/);
  });

  test("rejects a completely empty file", () => {
    expect(() => parseFeed("", fieldMap)).toThrow(/header/);
  });

  test("a header-only feed parses to zero rows", () => {
    expect(parseFeed(HEADER + "\n", fieldMap)).toEqual({ rows: [], skipped: [] });
  });

  test("handles a byte order mark and quoted multi-line text", () => {
    const text = "﻿" + csv(csvRow().replace(/,,,,,,/, ',,,,,"line one\nline two",'));
    const { rows } = parseFeed(text, fieldMap);
    expect(rows).toHaveLength(1);
    expect(rows[0].vin).toBe("VINAAAAAAAAAAAAA1");
  });
});

describe("mapBodyType", () => {
  test("maps body styles", () => {
    expect(mapBodyType("Pickup")).toBe("TRUCK");
    expect(mapBodyType("Sport Utility")).toBe("SUV");
    expect(mapBodyType("Cargo Van")).toBe("VAN");
    expect(mapBodyType("Sedan")).toBe("CAR");
    expect(mapBodyType("Minivan")).toBe("VAN");
    expect(mapBodyType("Crossover")).toBe("SUV");
    expect(mapBodyType("Coupe")).toBe("CAR");
    expect(mapBodyType("Boat")).toBe("OTHER");
    expect(mapBodyType("")).toBe("OTHER");
  });
});

describe("importInventory", () => {
  beforeEach(() => resetDb());

  const listed = (slug = SLUG) => prisma.vehicle.count({ where: { dealerSlug: slug, status: "LISTED" } });
  const get = (vin: string, slug = SLUG) => prisma.vehicle.findUniqueOrThrow({ where: { dealerSlug_vin: { dealerSlug: slug, vin } } });

  test("first import accepts any non-empty feed and records a run", async () => {
    const [a] = vins(1);
    const result = await importInventory(SLUG, [vehicle(a)]);
    expect(result).toEqual({ ok: true, added: 1, updated: 0, sold: 0 });
    expect(await listed()).toBe(1);
    const runs = await prisma.importRun.findMany();
    expect(runs).toHaveLength(1);
    expect(runs[0]).toMatchObject({ dealerSlug: SLUG, ok: true, rows: 1, added: 1, updated: 0, sold: 0, error: null });
    expect(runs[0].finishedAt).not.toBeNull();
  });

  test("import adds new, updates changed price, marks missing as SOLD", async () => {
    const [v1, v2, v3] = vins(3);
    await importInventory(SLUG, [vehicle(v1), vehicle(v2), vehicle(v3)]);
    const second = await importInventory(SLUG, [vehicle(v1, { price: 9000 }), vehicle(v2), vehicle(vins(4)[3])]);
    expect(second).toEqual({ ok: true, added: 1, updated: 1, sold: 1 });
    expect((await get(v1)).price).toBe(9000);
    const gone = await get(v3);
    expect(gone.status).toBe("SOLD");
    expect(gone.soldAt).not.toBeNull();
    expect((await get(v2)).status).toBe("LISTED");
  });

  test("soldAt is not refreshed on later imports and firstSeenAt never changes", async () => {
    const [v1, v2, v3] = vins(3);
    await importInventory(SLUG, [vehicle(v1), vehicle(v2), vehicle(v3)]);
    const first = await get(v1);
    await importInventory(SLUG, [vehicle(v1), vehicle(v2)]);
    const soldAt = (await get(v3)).soldAt;
    await importInventory(SLUG, [vehicle(v1), vehicle(v2)]);
    expect((await get(v3)).soldAt).toEqual(soldAt);
    expect((await get(v1)).firstSeenAt).toEqual(first.firstSeenAt);
    expect((await get(v1)).lastSeenAt.getTime()).toBeGreaterThanOrEqual(first.lastSeenAt.getTime());
  });

  test("relisted VIN returns to LISTED", async () => {
    const [v1, v2, v3] = vins(3);
    await importInventory(SLUG, [vehicle(v1), vehicle(v2), vehicle(v3)]);
    await importInventory(SLUG, [vehicle(v1), vehicle(v2)]);
    expect((await get(v3)).status).toBe("SOLD");
    const result = await importInventory(SLUG, [vehicle(v1), vehicle(v2), vehicle(v3)]);
    expect(result).toMatchObject({ ok: true, added: 0, updated: 1, sold: 0 });
    const back = await get(v3);
    expect(back.status).toBe("LISTED");
    expect(back.soldAt).toBeNull();
  });

  test("an unchanged vehicle is not counted as updated", async () => {
    const [v1] = vins(1);
    await importInventory(SLUG, [vehicle(v1, { photos: ["https://a.example.com/1.jpg"] })]);
    const again = await importInventory(SLUG, [vehicle(v1, { photos: ["https://a.example.com/1.jpg"] })]);
    expect(again).toMatchObject({ added: 0, updated: 0, sold: 0 });
  });

  test("rejects empty feed", async () => {
    const [v1, v2] = vins(2);
    await importInventory(SLUG, [vehicle(v1), vehicle(v2)]);
    const result = await importInventory(SLUG, []);
    expect(result.ok).toBe(false);
    expect(result.error).toMatch(/no usable rows/i);
    expect(await listed()).toBe(2);
    expect(await prisma.vehicle.count({ where: { status: "SOLD" } })).toBe(0);
    const run = await prisma.importRun.findFirstOrThrow({ orderBy: { startedAt: "desc" } });
    expect(run).toMatchObject({ ok: false, rows: 0, added: 0, updated: 0, sold: 0 });
    expect(run.error).toMatch(/no usable rows/i);
  });

  test("rejects an empty first feed too", async () => {
    expect((await importInventory(SLUG, [])).ok).toBe(false);
  });

  test("rejects feed under half of listed count", async () => {
    const ten = vins(10);
    await importInventory(SLUG, ten.map((v) => vehicle(v)));
    const result = await importInventory(SLUG, ten.slice(0, 4).map((v) => vehicle(v, { price: 1 })));
    expect(result.ok).toBe(false);
    expect(result.error).toMatch(/4.*10/);
    expect(await listed()).toBe(10);
    expect((await get(ten[0])).price).toBe(10000);
    expect(await prisma.importRun.count({ where: { ok: false } })).toBe(1);
  });

  test("accepts a feed of exactly half the listed count", async () => {
    const ten = vins(10);
    await importInventory(SLUG, ten.map((v) => vehicle(v)));
    const result = await importInventory(SLUG, ten.slice(0, 5).map((v) => vehicle(v)));
    expect(result).toEqual({ ok: true, added: 0, updated: 0, sold: 5 });
    expect(await listed()).toBe(5);
  });

  test("only touches the importing dealer's vehicles", async () => {
    const [v1, v2] = vins(2);
    await importInventory("other", [vehicle(v1), vehicle(v2)]);
    await importInventory(SLUG, [vehicle(v1, { price: 1 })]);
    expect(await listed("other")).toBe(2);
    expect((await get(v1, "other")).price).toBe(10000);
    expect((await get(v1, SLUG)).price).toBe(1);
    // the other dealer's count must not make this dealer's tiny feed look "too small"
    expect((await importInventory(SLUG, [vehicle(v1)])).ok).toBe(true);
  });

  test("VINs to preserve are not marked SOLD", async () => {
    const [v1, v2, v3] = vins(3);
    await importInventory(SLUG, [vehicle(v1), vehicle(v2), vehicle(v3)]);
    const result = await importInventory(SLUG, [vehicle(v1), vehicle(v2)], [v3]);
    expect(result.sold).toBe(0);
    expect((await get(v3)).status).toBe("LISTED");
    // without the preserve list the same feed sells it
    const sold = await importInventory(SLUG, [vehicle(v1), vehicle(v2)]);
    expect(sold.sold).toBe(1);
  });

  test("a feed whose only content is skipped rows (all preserved) is rejected and sells nothing", async () => {
    const [v1] = vins(1);
    await importInventory(SLUG, [vehicle(v1)]);
    const result = await importInventory(SLUG, [], [v1]);
    expect(result.ok).toBe(false);
    expect((await get(v1)).status).toBe("LISTED");
  });

  test("end to end: the sample feed imports, and a row skipped for a bad year does not sell its car", async () => {
    const first = parseFeed(sample, fieldMap);
    expect((await importInventory(SLUG, first.rows)).added).toBe(12);

    const broken = sample.replace(/^(TSTSAMPLE00000005,S105,)2017/m, "$1soon");
    const second = parseFeed(broken, fieldMap);
    expect(second.skipped).toEqual([expect.objectContaining({ reason: "invalid year", vin: "TSTSAMPLE00000005" })]);
    const result = await importInventory(
      SLUG,
      second.rows,
      second.skipped.flatMap((s) => (s.vin ? [s.vin] : [])),
    );
    expect(result).toMatchObject({ ok: true, sold: 0 });
    expect(await listed()).toBe(12);
  });

  test("a failure inside the import changes nothing and is recorded", async () => {
    const [v1, v2] = vins(2);
    await importInventory(SLUG, [vehicle(v1), vehicle(v2)]);
    // price beyond Int range makes the database reject the second row mid-transaction
    const result = await importInventory(SLUG, [vehicle(v1, { price: 5 }), vehicle(v2, { price: 3_000_000_000 })]);
    expect(result.ok).toBe(false);
    expect((await get(v1)).price).toBe(10000);
    expect(await prisma.importRun.count({ where: { ok: false } })).toBe(1);
  });
});
