import { readFileSync } from "node:fs";
import path from "node:path";
import { beforeEach, describe, expect, test } from "vitest";
import { prisma } from "@/db/client";
import { getDealer } from "@/dealers";
import { vehicleTitle } from "@/inventory/format";
import { guardReply } from "@/leads/guard";
import { templateReply } from "@/leads/reply";
import { plainText, wholeNumber } from "@/inventory/feed-text";
import { mapBodyType, parseFeed, type VehicleInput } from "@/inventory/feed";
import { importInventory } from "@/inventory/import";
import { resetDb } from "./helpers/db";
import { context, email } from "./helpers/reply";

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
          photos: '"https://a.example.com/1.jpg| http://a.example.com/2.jpg |javascript:alert(1)|ftp://x/y.jpg|/relative.jpg|data:image/png;base64,AAAA|not a url"',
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

describe("a row whose cells may have shifted", () => {
  const VIN = "1GCWGAFP0K1200001";
  const PHOTO = "https://a.example.com/1.jpg";
  const cells = [VIN, "S1", "2019", "Chevrolet", "Express 2500", "LT", "$18,500", "98200", "Van", "RWD", "Automatic", "Gas", "White", "Clean", PHOTO];
  const quoted = (cell: string) => (cell.includes(",") ? `"${cell}"` : cell);
  /** The row with some cells changed, as it stands in the file. A list: several cells, or none. */
  const row = (changes: Record<number, string | string[]> = {}) => cells.flatMap((cell, i) => changes[i] ?? quoted(cell)).join(",");
  const others = Array.from({ length: 3 }, (_, i) => csvRow({ vin: `VINBBBBBBBBBBBBB${i}` }));
  const read = (...rows: string[]) => parseFeed(csv(...rows, ...others), fieldMap);

  test("the whole row is fine as it is", () => {
    expect(read(row()).rows[0]).toMatchObject({ vin: VIN, price: 18500, mileage: 98200, photos: [PHOTO] });
  });
  test.each<[string, string, number]>([
    ["the stock number's cell is missing", row({ 1: [] }), 14],
    ["the stock number's cell is missing, and there is no photo", row({ 1: [], 14: "" }), 14],
    ["a cell too many", row({ 1: ["S1", "extra"] }), 16],
    ["a comma without quotes in the price", row({ 6: "$18,500" }), 16],
    ["two of them, in price and mileage", row({ 6: "$18,500", 7: "42,100" }), 17],
    ["a comma without quotes in the price, and there is no photo", row({ 6: "$18,500", 14: "" }), 16],
    ["a comma without quotes in the price, and neither text nor photo", row({ 6: "$18,500", 13: "", 14: "" }), 16],
    ["a comma without quotes in the trim", row({ 5: "LT, long" }), 16],
    ["a comma without quotes in the stock number", row({ 1: "S1,A" }), 16],
    ["the row ends early", cells.slice(0, 5).join(","), 5],
  ])("%s", (_, line, count) => {
    const { rows, skipped } = read(line);
    expect(rows.map(({ vin }) => vin)).not.toContain(VIN);
    expect(rows).toHaveLength(3);
    expect(skipped).toEqual([{ line: 2, reason: `${count} cells instead of 15, so nothing in this row was used`, vin: VIN, cells: expect.any(Array) }]);
  });
  test("the VIN is found where it has shifted to, and nothing else is taken for one", () => {
    const back = HEADER.replace("VIN,StockNumber", "StockNumber,VIN");
    const stockFirst = (line: string) => line.replace(/^([^,]*),([^,]*)/, "$2,$1");
    const { skipped } = parseFeed([back, row({ 1: [] }), ...others.map(stockFirst)].join("\n"), fieldMap);
    expect(skipped).toMatchObject([{ vin: VIN }]);
    expect(read(row({ 0: [] })).skipped[0].vin).toBeUndefined();
  });
  test("rows longer than the header are never used, however many there are", () => {
    const { rows, skipped } = parseFeed(csv(`${row()},`, ...others.map((line) => `${line},`)), fieldMap);
    expect(rows).toEqual([]);
    expect(skipped).toHaveLength(4);
  });
  test("cells beyond the header's names have to be empty", () => {
    expect(parseFeed([`${HEADER},`, `${row()},x`, `${row()},`].join("\n"), fieldMap)).toMatchObject({ rows: [{ vin: VIN }], skipped: [{ line: 2 }] });
  });
  test("rows with nothing in them are no rows", () => {
    expect(parseFeed(csv(row(), ",".repeat(14), ",,"), fieldMap)).toMatchObject({ rows: [{ vin: VIN }], skipped: [] });
  });

  describe("the same comma without quotes in many rows", () => {
    const vinOf = (i: number) => `1GCWGAFP0K12000${10 + i}`;
    const file = (header: string, change: (i: number) => Record<number, string | string[]>, end = "") =>
      [header, ...Array.from({ length: 6 }, (_, i) => row({ 0: vinOf(i), ...change(i) }) + end)].join("\n");
    test("in every price, and the last column is always empty: no row is used", () => {
      const text = file(HEADER, () => ({ 6: "$18,500", 14: "" }));
      expect(parseFeed(text, fieldMap)).toMatchObject({ rows: [], skipped: { length: 6 } });
    });
    test("the same where the empty last cell is left out", () => {
      const { rows, skipped } = parseFeed(file(HEADER, () => ({ 6: "$18,500", 14: [] })), fieldMap);
      expect(rows).toEqual([]);
      expect(skipped[0]).toMatchObject({ vin: vinOf(0), reason: 'a number split at its comma ("$18" and "500"), so nothing in this row was used' });
    });
    test.each([["", ""], ["[]", []]] as const)("in every mileage, with plain prices and no photos (%s)", (_, photo) => {
      const text = file(HEADER, () => ({ 6: "18500", 7: "98,200", 14: photo as string | string[] }));
      expect(parseFeed(text, fieldMap)).toMatchObject({ rows: [], skipped: { length: 6 } });
    });
    test.each([["", ""], ["[]", []]] as const)("in a price of 118,500 dollars, without photos (%s)", (_, photo) => {
      const text = file(HEADER, () => ({ 6: "$118,500", 14: photo as string | string[] }));
      expect(parseFeed(text, fieldMap)).toMatchObject({ rows: [], skipped: { length: 6 } });
    });
    test.each([["and the rows do too", ","], ["and the rows don't", ""]])("in half of the rows, and the header ends with a comma %s: the good ones are used", (_, end) => {
      const { rows, skipped } = parseFeed(file(`${HEADER},`, (i) => ({ 6: i % 2 ? "$18,500" : '"$18,500"', 14: "" }), end), fieldMap);
      expect(rows.map(({ vin, price, mileage }) => [vin, price, mileage])).toEqual([0, 2, 4].map((i) => [vinOf(i), 18500, 98200]));
      expect(skipped.map(({ vin }) => vin)).toEqual([1, 3, 5].map(vinOf));
    });
    test("such a file is rejected and changes nothing", async () => {
      await resetDb();
      await importInventory(SLUG, [0, 1].map((i) => vehicle(vinOf(i), { price: 18500 })));
      const { rows, skipped } = parseFeed(file(HEADER, () => ({ 6: "$18,500", 14: "" })), fieldMap);
      expect(await importInventory(SLUG, rows, skipped)).toMatchObject({ ok: false });
      expect(await prisma.vehicle.count({ where: { status: "LISTED", price: 18500 } })).toBe(2);
    });
  });
  test.each<[string, Record<number, string | string[]>]>([
    ["a price with cents", { 6: "$18,500.00", 14: [] }],
    ["a mileage with its unit", { 7: "98,200 mi", 14: [] }],
    ["a price with its currency", { 6: "18,500 USD", 14: [] }],
  ])("a split number is found too: %s", (_, changes) => {
    expect(read(row(changes))).toMatchObject({ rows: { length: 3 }, skipped: [{ vin: VIN }] });
  });
  test.each<[string, Record<number, string | string[]>]>([
    ["a new car with 12 miles", { 7: "12" }],
    ["and a mileage with its unit", { 7: "12 mi" }],
    ["a new car without a price", { 6: "", 7: "12" }],
    ["a price of three digits", { 6: "$950" }],
    ["a mileage before a word of three letters", { 7: "7", 8: "SUV" }],
  ])("a real small number is fine: %s", (_, changes) => {
    expect(read(row(changes))).toMatchObject({ rows: { length: 4 }, skipped: [] });
  });
  test.each(["0", "$0"])("a nearly new car with the price %s has no price, but its 500 miles", (price) => {
    expect(read(row({ 6: price, 7: "500" }))).toMatchObject({ rows: [{ vin: VIN, price: 0, mileage: 500 }, {}, {}, {}], skipped: [] });
  });
  test("a small mileage before a year or a name with digits is fine", () => {
    const header = "VIN,Price,Mileage,Year,Make,Model";
    const map = { vin: "VIN", price: "Price", mileage: "Mileage", year: "Year", make: "Make", model: "Model" };
    expect(parseFeed([header, `${VIN},18500,12,2026,Mazda,3`].join("\n"), map)).toMatchObject({ rows: [{ mileage: 12, year: 2026, price: 18500 }], skipped: [] });
  });
  test("empty cells at the end of the header only, or of every line, are fine", () => {
    expect(parseFeed([`${HEADER},,`, row(), ...others].join("\n"), fieldMap)).toMatchObject({ rows: { length: 4 }, skipped: [] });
    expect(parseFeed([HEADER, row(), ...others].map((line) => `${line},,`).join("\n"), fieldMap)).toMatchObject({ rows: { length: 4 }, skipped: [] });
  });
  test("a file of shifted rows only has no usable row", () => {
    const shifted = [row({ 1: "S,1", 14: "" }), row({ 0: "1GCWGAFP0K1200002", 1: "S,1" })];
    expect(parseFeed(csv(...shifted), fieldMap)).toMatchObject({ rows: [], skipped: { length: 2 } });
    expect(parseFeed(csv(shifted[0]), fieldMap)).toMatchObject({ rows: [], skipped: { length: 1 } });
  });

  describe("of a listed car", () => {
    beforeEach(() => resetDb());
    const express = { year: 2019, make: "Chevrolet", model: "Express 2500", price: 18500, mileage: 98200, bodyType: "VAN" } as const;
    const listBefore = (vin = VIN) => importInventory(SLUG, [vehicle(vin, express), ...others.map((_, i) => vehicle(`VINBBBBBBBBBBBBB${i}`))]);
    const importWith = async (line: string) => {
      const { rows, skipped } = read(line);
      expect(await importInventory(SLUG, rows, skipped)).toMatchObject({ ok: true, sold: 0 });
      return prisma.vehicle.findFirstOrThrow({ where: { make: "Chevrolet" } });
    };
    test.each([
      ["a cell is missing", row({ 1: [] })],
      ["a comma in the stock number", row({ 1: "S1,A" })],
      ["a comma in the price", row({ 6: "$18,500" })],
      ["it ends early", cells.slice(0, 4).join(",")],
    ])("%s: it stays listed without a price, and the run names the car", async (_, line) => {
      await listBefore();
      expect(await importWith(line)).toMatchObject({ ...express, status: "LISTED", price: 0 });
      const run = await prisma.importRun.findFirstOrThrow({ orderBy: { startedAt: "desc" } });
      expect(run).toMatchObject({ skipped: 1, skippedRows: [{ line: 2, vin: VIN, car: "2019 Chevrolet Express 2500", reason: expect.stringContaining("cells instead of 15") }] });
      expect(JSON.stringify(run.skippedRows)).not.toContain("Clean");
    });
    test("also with an old, short VIN", async () => {
      await listBefore("CE249S1234");
      expect(await importWith(row({ 0: "ce249s1234", 1: [] }))).toMatchObject({ status: "LISTED", price: 0, vin: "CE249S1234" });
    });
    test("the next reply names no price", async () => {
      await listBefore();
      const ctx = context("VEHICLE", { vehicle: await importWith(row({ 1: [] })) });
      const { text } = templateReply(ctx);
      expect(text).toContain(`The ${vehicleTitle(ctx.vehicle!)} is currently listed.`);
      expect(text).not.toContain("$");
      for (const price of ["$18,500", "$98,200"]) expect(guardReply(email(`The Chevrolet Express is currently listed at ${price}.`), ctx)).toMatchObject({ ok: false });
    });
    describe("and a row that names no car", () => {
      const unnamed = row({ 0: [] });
      const good = others.slice(1);
      const HOUR = 60 * 60 * 1000;
      const seen = (hours: number) => prisma.vehicle.updateMany({ where: { vin: VIN }, data: { lastSeenAt: new Date(Date.now() - hours * HOUR) } });
      const now = () => prisma.vehicle.findFirstOrThrow({ where: { vin: VIN } });
      const importFile = async (...lines: string[]) => {
        const { rows, skipped } = parseFeed(csv(...lines), fieldMap);
        return importInventory(SLUG, rows, skipped);
      };
      const lastRun = () => prisma.importRun.findFirstOrThrow({ orderBy: { startedAt: "desc" } });

      test("a car that is missing waits for 48 hours without a price, and is sold then", async () => {
        await listBefore();
        await seen(47.9);
        const { lastSeenAt } = await now();
        expect(await importFile(unnamed, ...others)).toMatchObject({ ok: true, sold: 0, updated: expect.any(Number) });
        expect(await now()).toMatchObject({ status: "LISTED", price: 0, mileage: 98200, lastSeenAt });
        expect(await lastRun()).toMatchObject({ waiting: 1, sold: 0, skipped: 1 });
        expect(await importFile(unnamed, ...others)).toMatchObject({ sold: 0, updated: 0 });
        expect(await now()).toMatchObject({ lastSeenAt });
        await seen(48.1);
        expect(await importFile(unnamed, ...others)).toMatchObject({ sold: 1 });
        expect(await now()).toMatchObject({ status: "SOLD" });
        expect(await lastRun()).toMatchObject({ waiting: 0 });
      });
      test("it gets its price back with a good row", async () => {
        await listBefore();
        await importFile(unnamed, ...others);
        await importFile(row(), ...others);
        expect(await now()).toMatchObject({ status: "LISTED", price: 18500 });
      });
      test("every missing car waits, also with a missing VIN in a whole row", async () => {
        await listBefore();
        expect(await importFile(row({ 0: "" }), ...good)).toMatchObject({ sold: 0 });
        expect(await lastRun()).toMatchObject({ waiting: 2 });
      });
      test.each([["a row that names its car", row({ 0: "1GCWGAFP0K1200009", 1: [] })], ["a car that came twice", others[1]]])("%s lets a missing one be sold at once", async (_, line) => {
        await listBefore();
        expect(await importFile(line, ...others)).toMatchObject({ sold: 1 });
        expect(await lastRun()).toMatchObject({ waiting: 0 });
      });
      test("the stock number isn't used to find the car", async () => {
        await listBefore();
        await prisma.vehicle.updateMany({ where: { vin: VIN }, data: { stockNumber: "UNIQUE" } });
        await seen(49);
        expect(await importFile(row({ 0: [], 1: "UNIQUE" }), ...others)).toMatchObject({ sold: 1 });
      });
    });
    test("a good row of the same car counts", async () => {
      await listBefore();
      const { rows, skipped } = read(row(), row({ 1: [] }));
      await importInventory(SLUG, rows, skipped);
      expect(await prisma.vehicle.findFirstOrThrow({ where: { vin: VIN } })).toMatchObject({ price: 18500, status: "LISTED" });
    });
    test("a rejected file keeps its skipped rows for the owner's page", async () => {
      await listBefore();
      const { rows, skipped } = parseFeed(csv(row({ 1: [] }), csvRow({ vin: "VINBBBBBBBBBBBBB0" })), fieldMap);
      expect(await importInventory(SLUG, rows, skipped)).toMatchObject({ ok: false });
      expect(await prisma.importRun.findFirstOrThrow({ where: { ok: false } })).toMatchObject({ rows: 1, skipped: 1, skippedRows: [{ line: 2, vin: VIN, car: "2019 Chevrolet Express 2500" }] });
      expect(await prisma.vehicle.findFirstOrThrow({ where: { vin: VIN } })).toMatchObject({ price: 18500, status: "LISTED" });
    });
  });
});

describe("what a cell can hold", () => {
  test.each([
    ["$18,500", 18500], ["18500", 18500], ["$18500 USD", 18500], ["USD 18,500", 18500], ["US$ 18,500.00", 18500], ["18500.0000", 18500], ["$12,500.60", 12501], ["18 500", 18500],
    ["18.500", 0], ["1.234", 0], ["-5", 0], ["call", 0], ["18,50", 0], ["$18,500 or best offer", 0], ["18500 mi", 0], ["", 0], [undefined, 0],
    ["9,500 800", 0], ["9 500,800", 0], ["1,234,567", 1234567], ["99", 0], ["99.49", 0], ["$18", 0], ["100", 100], ["2147483647", 2147483647], ["2147483648", 0], ["98200098200", 0],
  ])("the price %j is %i", (typed, price) => expect(wholeNumber(typed, "dollars")).toBe(price));
  test.each([["42,100 mi", 42100], ["42100 miles", 42100], ["42,100 Mi.", 42100], ["42100", 42100], ["1 mile", 1], ["42,100 km", 0], ["42,100 500", 0], ["99999999999", 0], ["TMU", 0], ["$42,100", 0]])(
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
    ["Caf&eacute; cr&egrave;me, &Eacute;T&Eacute;, 5 &euro;, 2&times;, &frac14;", "Café crème, ÉTÉ, 5 €, 2×, ¼"],
    ["Caf&amp;eacute;", "Café"],
    ["<section>Nice</section><section>Car</section><o:p></o:p>", "Nice\nCar"],
    ['<st1:city w:st="on">Portland</st1:city> <label for="x">car</label>', "Portland car"],
    ["One<!-- <b>note</b> > --> owner<![endif]--><?xml:namespace prefix = o />", "One owner"],
    ["&lt;!-- note --&gt;Clean", "Clean"],
    ["Clean title <!-- cut o", "Clean title"],
    ['Clean title <span style="col', "Clean title"],
    ["&amp;lt;b&amp;gt;Clean&amp;lt;/b&amp;gt;", "Clean"],
    ["Call <us today>, a<b", "Call <us today>, a<b"],
    ["", null],
  ])("the text %j becomes %j", (typed, shown) => expect(plainText(typed)).toBe(shown));
  test("a huge cell is cut before it is cleaned, so it can't hold up the import", () => {
    const started = performance.now();
    for (const part of ["<a =", "<!--", "<script>", " ", "<a " + "= ".repeat(9), "&lt;", "</script ", "\n "]) {
      expect(plainText(`Nice ${part.repeat(300_000)}`)?.length ?? 0).toBeLessThanOrEqual(20_000);
    }
    for (const text of [" ".repeat(1_000_000), "1".repeat(1_000_000), ", ".repeat(500_000)]) expect(wholeNumber(`1${text}x`, "miles")).toBe(0);
    expect(wholeNumber("9".repeat(1000), "dollars")).toBe(0);
    expect(performance.now() - started).toBeLessThan(1500);
    expect(plainText("x".repeat(19_000))).toHaveLength(19_000);
    expect(parseFeed(csv(csvRow({ vin: "V".repeat(5000) })), fieldMap)).toMatchObject({ rows: [], skipped: [{ reason: "VIN too long" }] });
  });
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
    ["Cabriolet", "CAR"], ["Roadster", "CAR"], ["4dr Car", "CAR"], ["Sport Wagon", "CAR"], ["Hatchback 4D", "CAR"], ["QuadCab", "TRUCK"], ["ExtCab", "TRUCK"], ["CrewCab", "TRUCK"], ["KingCab 4x4", "TRUCK"], ["Sportback", "CAR"], ["SUV 4WD", "SUV"],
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
    const result = await importInventory(SLUG, [vehicle(v1), vehicle(v2)], [{ line: 4, reason: "invalid year", vin: v3 }]);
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
    expect(await importInventory(SLUG, [...rows, ...more], skipped)).toMatchObject({ ok: true, updated: 3, sold: 0 });
    expect([(await get(v2)).price, (await get(v3)).price, (await get(v4)).price]).toEqual([0, 0, 0]);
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
