import { parse } from "csv-parse/sync";
import type { BodyType } from "@/generated/prisma/client";
import { plainLine, plainText, wholeNumber } from "./feed-text";

export type VehicleInput = {
  vin: string;
  stockNumber: string;
  year: number;
  make: string;
  model: string;
  trim: string | null;
  /** Whole dollars. 0 means "Call for price". */
  price: number;
  mileage: number;
  bodyType: BodyType;
  drivetrain: string | null;
  transmission: string | null;
  fuel: string | null;
  exteriorColor: string | null;
  description: string | null;
  photos: string[];
};

export type SkippedRow = {
  /** 1-based line of the file (the header is line 1). */
  line: number;
  reason: string;
  /** Present when the row's VIN was readable, so the car is not mistaken for a sold one. */
  vin?: string;
  /** The price in the row, if its VIN was readable. 0: none that we can read. */
  price?: number;
};

/** Not a missing car: the later row has it. */
export const DUPLICATE = "duplicate VIN (later row used)";

export type ParsedFeed = { rows: VehicleInput[]; skipped: SkippedRow[] };

/** Our field names. The dealer's fieldMap says which feed column holds each one. */
const REQUIRED_FIELDS = ["vin", "year", "make", "model", "price"] as const;

export function mapBodyType(raw: string): BodyType {
  const s = raw.toLowerCase();
  if (/pickup|truck/.test(s)) return "TRUCK";
  if (/suv|sport utility|crossover/.test(s)) return "SUV";
  if (/van|cargo/.test(s)) return "VAN";
  // "Crew Cab", "SuperCrew", "Double Cab", "Long Bed": a pickup by its cab or bed.
  if (/\bcab\b|supercab|crew|\bbed\b/.test(s)) return "TRUCK";
  if (/sedan|coupe|hatch|convertible|cabrio|roadster|wagon|fastback|liftback|\bcars?\b/.test(s)) return "CAR";
  return "OTHER";
}

/** What separates the photo links in a cell, unless the dealer's config says otherwise. */
const PHOTO_SEPARATOR = "|";

function photoUrls(value: string | undefined, separator: string): string[] {
  return (value ?? "")
    .split(separator)
    .map((p) => p.trim())
    .filter((p) => {
      // Two links in one: they are separated by something else. Better no photo than a broken one.
      if (/[,;|\s]https?:/i.test(p)) return false;
      try {
        const { protocol } = new URL(p);
        return protocol === "http:" || protocol === "https:";
      } catch {
        return false;
      }
    });
}

/**
 * Parses a DealerCenter CSV. Throws when the feed cannot be read at all (no header, or a column
 * the field map needs is missing); otherwise returns usable rows and the rows it had to skip.
 */
export function parseFeed(csv: string, fieldMap: Record<string, string>, photoSeparator = PHOTO_SEPARATOR): ParsedFeed {
  for (const field of REQUIRED_FIELDS) {
    if (!fieldMap[field]) throw new Error(`Field map has no column for required field "${field}"`);
  }

  let header: string[] | undefined;
  const parsed = parse(csv, {
    columns: (h: string[]) => (header = h.map((c) => c.trim())),
    bom: true,
    skip_empty_lines: true,
    relax_column_count: true,
    trim: true,
    info: true,
  }) as { record: Record<string, string>; info: { lines: number } }[];
  const records = parsed.map((r) => ({ record: r.record, line: r.info.lines }));

  if (!header) throw new Error("Feed has no header row");
  const missing = REQUIRED_FIELDS.map((f) => fieldMap[f]).filter((col) => !header!.includes(col));
  if (missing.length) throw new Error(`Feed is missing column(s): ${missing.join(", ")}`);

  const col = (record: Record<string, string>, field: string): string | undefined =>
    fieldMap[field] ? record[fieldMap[field]] : undefined;

  const maxYear = new Date().getFullYear() + 2;
  const byVin = new Map<string, { row: VehicleInput; line: number }>();
  const skipped: SkippedRow[] = [];

  for (const { record, line } of records) {
    const vin = (col(record, "vin") ?? "").trim().toUpperCase();
    if (!vin) {
      skipped.push({ line, reason: "missing VIN" });
      continue;
    }
    const price = wholeNumber(col(record, "price"), "dollars");
    const year = Number(col(record, "year"));
    const make = plainLine(col(record, "make"));
    const model = plainLine(col(record, "model"));
    const problem =
      !Number.isInteger(year) || year < 1950 || year > maxYear ? "invalid year" : !make ? "missing make" : !model ? "missing model" : null;
    if (problem) {
      skipped.push({ line, reason: problem, vin, price });
      continue;
    }

    const previous = byVin.get(vin);
    if (previous) skipped.push({ line: previous.line, reason: DUPLICATE, vin });
    byVin.set(vin, {
      line,
      row: {
        vin,
        stockNumber: plainLine(col(record, "stockNumber")) ?? "",
        year,
        make: make!,
        model: model!,
        trim: plainLine(col(record, "trim")),
        price,
        mileage: wholeNumber(col(record, "mileage"), "miles"),
        bodyType: mapBodyType(col(record, "bodyStyle") ?? ""),
        drivetrain: plainLine(col(record, "drivetrain")),
        transmission: plainLine(col(record, "transmission")),
        fuel: plainLine(col(record, "fuel")),
        exteriorColor: plainLine(col(record, "exteriorColor")),
        description: plainText(col(record, "description")),
        photos: photoUrls(col(record, "photos"), photoSeparator),
      },
    });
  }

  skipped.sort((a, b) => a.line - b.line);
  return { rows: [...byVin.values()].map((v) => v.row), skipped };
}
