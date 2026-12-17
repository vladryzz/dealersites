import { readFileSync } from "node:fs";
import path from "node:path";
import { beforeEach, describe, expect, test } from "vitest";
import { prisma } from "@/db/client";
import { getDealer } from "@/dealers";
import { plainText, wholeNumber } from "@/inventory/feed-text";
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

describe("what a cell can hold", () => {
  test.each([
    ["$18,500", 18500], ["18500", 18500], ["$18500 USD", 18500], ["USD 18,500", 18500], ["US$ 18,500.00", 18500], ["18500.0000", 18500], ["$12,500.60", 12501], ["18 500", 18500],
    ["18.500", 0], ["1.234", 0], ["-5", 0], ["call", 0], ["18,50", 0], ["$18,500 or best offer", 0], ["18500 mi", 0], ["", 0], [undefined, 0],
  ])("the price %j is %i", (typed, price) => expect(wholeNumber(typed, "dollars")).toBe(price));
  test.each([["42,100 mi", 42100], ["42100 miles", 42100], ["42,100 Mi.", 42100], ["42100", 42100], ["1 mile", 1], ["42,100 km", 0], ["TMU", 0], ["$42,100", 0]])(
    "the mileage %j is %i", (typed, mileage) => expect(wholeNumber(typed, "miles")).toBe(mileage),
  );
  test.each([
    ["<b>One&nbsp;owner</b><br>Clean title", "One owner\nClean title"],
    ["&lt;p&gt;Nice&lt;/p&gt;&lt;p&gt;Car&lt;/p&gt;", "Nice\nCar"],
    ["Tom&#39;s &amp; Ann&#x2019;s &quot;car&quot;", "Tom's & Ann\u2019s \"car\""],
    ["Under <5 miles, a < b, &unknown; &#0;&#55296;", "Under <5 miles, a < b, &unknown;"],
    ["a\u0000b\r\n\r\n\r\n\r\nc  d", "ab\n\nc d"],
    ['<style>p { color: red }</style><p class="x">Hi</p><script>bad()</script>', "Hi"],
    ["<br/>&nbsp;", null],
    ["", null],
  ])("the text %j becomes %j", (typed, shown) => expect(plainText(typed)).toBe(shown));
  test("names are cleaned too, and stay on one line", () => {
    expect(parseFeed(csv(csvRow({ make: "Chrysler", model: "Town &amp; Country" })), fieldMap).rows[0].model).toBe("Town & Country");
  });
  test("photos are split where the dealer's config says, and links that run together are no photo", () => {
    const photos = '"https://a.example.com/1.jpg,https://a.example.com/2.jpg"';
    expect(parseFeed(csv(csvRow({ photos })), fieldMap, ",").rows[0].photos).toEqual(["https://a.example.com/1.jpg", "https://a.example.com/2.jpg"]);
    expect(parseFeed(csv(csvRow({ photos })), fieldMap).rows[0].photos).toEqual([]);
    const proxied = "https://a.example.com/fetch/https://b.example.com/1.jpg";
    expect(parseFeed(csv(csvRow({ photos: proxied })), fieldMap).rows[0].photos).toEqual([proxied]);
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
  test.each([
    ["Crew Cab", "TRUCK"], ["Extended Cab", "TRUCK"], ["Quad Cab", "TRUCK"], ["Double Cab", "TRUCK"], ["SuperCrew", "TRUCK"], ["Crew Cab Pickup", "TRUCK"],
    ["4D Double Cab", "TRUCK"], ["Regular Cab Long Bed", "TRUCK"], ["Cargo", "VAN"], ["Extended Cargo Van", "VAN"], ["Passenger Van", "VAN"],
    ["Cabriolet", "CAR"], ["Roadster", "CAR"], ["4dr Car", "CAR"], ["Sport Wagon", "CAR"], ["Hatchback 4D", "CAR"], ["SUV 4WD", "SUV"],
  ])("%s is a %s", (style, type) => expect(mapBodyType(style)).toBe(type));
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
    const result = await importInventory(SLUG, [vehicle(v1), vehicle(v2)], [{ line: 4, reason: "invalid year", vin: v3, price: 10000 }]);
    expect(result.sold).toBe(0);
    expect((await get(v3)).status).toBe("LISTED");
    // without the preserve list the same feed sells it
    const sold = await importInventory(SLUG, [vehicle(v1), vehicle(v2)]);
    expect(sold.sold).toBe(1);
  });

  test("a listed car whose row can't be used doesn't keep an old price", async () => {
    const [v1, v2, v3, v4] = vins(4);
    await importInventory(SLUG, vins(4).map((vin) => vehicle(vin)));
    const text = csv(csvRow({ vin: v1 }), csvRow({ vin: v2, year: "soon", price: "$9000" }), csvRow({ vin: v3, year: "soon", price: "ask" }), csvRow({ vin: v4, make: "", price: "10000" }));
    const { rows, skipped } = parseFeed(text, fieldMap);
    expect(await importInventory(SLUG, rows, skipped)).toMatchObject({ ok: false }); // under half
    expect((await get(v2)).price).toBe(10000);
    const more = [vehicle("VINMORE0000000001"), vehicle("VINMORE0000000002")];
    expect(await importInventory(SLUG, [...rows, ...more], skipped)).toMatchObject({ ok: true, updated: 2, sold: 0 });
    expect([(await get(v2)).price, (await get(v3)).price, (await get(v4)).price]).toEqual([9000, 0, 10000]);
    expect(await listed()).toBe(6);
  });

  test("a run says what the file lacked", async () => {
    const [v1, v2, v3] = vins(3);
    const { rows, skipped } = parseFeed(
      csv(csvRow({ vin: v1, price: "ask" }), csvRow({ vin: v2, photos: "https://a.example.com/1.jpg" }), csvRow({ vin: v2 }), csvRow({ vin: "" }), csvRow({ vin: v3, year: "soon" })),
      fieldMap,
    );
    await importInventory(SLUG, rows, skipped);
    expect(await prisma.importRun.findFirstOrThrow()).toMatchObject({
      ok: true, rows: 2, skipped: 2, noPrice: 1, noMileage: 0, noPhoto: 2,
      skippedRows: [
        { line: 3, reason: "duplicate VIN (later row used)", vin: v2 },
        { line: 5, reason: "missing VIN", vin: null },
        { line: 6, reason: "invalid year", vin: v3 },
      ],
    });
  });

  test("a feed whose only content is skipped rows (all preserved) is rejected and sells nothing", async () => {
    const [v1] = vins(1);
    await importInventory(SLUG, [vehicle(v1)]);
    const result = await importInventory(SLUG, [], [{ line: 2, reason: "invalid year", vin: v1 }]);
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
      second.skipped,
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
