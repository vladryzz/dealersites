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
  /** The price in the row, if its VIN was readable. 0 or missing: none that we can read or trust. */
  price?: number;
  /** Only if they may have shifted: what stands in the row, to find out which car it is about. Not stored. */
  cells?: string[];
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
  // "Crew Cab", "SuperCrew", "Double Cab", "QuadCab", "Long Bed": a pickup by its cab or bed.
  if (/cab\b|crew|\bbed\b/.test(s)) return "TRUCK";
  if (/sedan|coupe|hatch|convertible|cabrio|roadster|wagon|fastback|liftback|sportback|\bcars?\b/.test(s)) return "CAR";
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

const isEmpty = (cell: string) => cell === "";
const LOOKS_LIKE_VIN = /^(?=.*\d)(?=.*[A-Z])[A-Z\d]{17}$/;

/**
 * How many cells each row has to have: as many as the header, or as most rows have if those differ from the header
 * only by empty cells at the end. Empty cells at the end of a single row don't count as that: a car without a photo,
 * whose price has a comma without quotes, looks just the same.
 */
function cellsPerRow(header: string[], rows: string[][]): number {
  const named = header.findLastIndex((name) => !isEmpty(name)) + 1;
  const counts = new Map<number, number>();
  for (const row of rows) {
    if (row.length >= named && row.slice(named).every(isEmpty)) counts.set(row.length, (counts.get(row.length) ?? 0) + 1);
  }
  const [usual] = [...counts].find(([, count]) => count >= 2 && count > rows.length / 2) ?? [];
  return usual ?? header.length;
}

/**
 * Parses a DealerCenter CSV. Throws when the feed cannot be read at all (no header, or a column
 * the field map needs is missing); otherwise returns usable rows and the rows it had to skip.
 */
export function parseFeed(csv: string, fieldMap: Record<string, string>, photoSeparator = PHOTO_SEPARATOR): ParsedFeed {
  for (const field of REQUIRED_FIELDS) {
    if (!fieldMap[field]) throw new Error(`Field map has no column for required field "${field}"`);
  }

  const [first, ...records] = parse(csv, {
    bom: true,
    skip_empty_lines: true,
    relax_column_count: true,
    trim: true,
    info: true,
  }) as unknown as { record: string[]; info: { lines: number } }[];

  const header = first?.record;
  if (!header) throw new Error("Feed has no header row");
  const missing = REQUIRED_FIELDS.map((f) => fieldMap[f]).filter((col) => !header.includes(col));
  if (missing.length) throw new Error(`Feed is missing column(s): ${missing.join(", ")}`);

  const places = new Map(header.map((name, place) => [name, place]));
  const col = (record: string[], field: string): string | undefined => record[places.get(fieldMap[field]) ?? -1];
  const expected = cellsPerRow(header, records.map(({ record }) => record));

  const maxYear = new Date().getFullYear() + 2;
  const byVin = new Map<string, { row: VehicleInput; line: number }>();
  const skipped: SkippedRow[] = [];

  for (const { record, info: { lines: line } } of records) {
    const vin = (col(record, "vin") ?? "").trim().toUpperCase();
    if (record.length !== expected) {
      // A cell is missing, or a comma has no quotes around it: the mileage may stand where the price belongs.
      const cells = record.filter((cell) => !isEmpty(cell)).map((cell) => cell.toUpperCase());
      skipped.push({
        line,
        reason: `${record.length} cells instead of ${expected}, so nothing in this row was used`,
        vin: [vin, ...cells].find((cell) => LOOKS_LIKE_VIN.test(cell)),
        cells,
      });
      continue;
    }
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
