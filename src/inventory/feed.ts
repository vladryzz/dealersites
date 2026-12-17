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
/** More than any VIN has. The database refuses the whole import for a very long one. */
const MAX_VIN = 30;

/** "18,500" without quotes around it is two cells, "18" and "500". Then everything after it has shifted. */
const NUMBER_START = /^(?:US\s?\$|USD\s*\$?|\$)?\s?[1-9]\d{0,2}$/i;
const NUMBER_REST = /^\d{3}(?:\.\d{1,2})?(?:\s?(?:mi\.?|miles?|USD|dollars))?$/i;

/** Whether a skipped row says which car it is about, be it one that we have or a new one. */
export const namesCar = ({ vin }: SkippedRow): boolean => vin !== undefined && LOOKS_LIKE_VIN.test(vin);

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
    skip_records_with_empty_values: true,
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
  // Some headers end with a comma, and their rows may or may not. Anything else in a row means that it has shifted.
  const named = header.findLastIndex((name) => !isEmpty(name)) + 1;
  const fits = (row: string[]) => row.length === named || (row.length === header.length && row.slice(named).every(isEmpty));
  const splitNumber = (row: string[]): [string, string] | null => {
    for (const field of ["price", "mileage"]) {
      const place = places.get(fieldMap[field]) ?? -1;
      const [start = "", rest = ""] = place < 0 ? [] : row.slice(place, place + 2);
      if (NUMBER_START.test(start) && NUMBER_REST.test(rest)) return [start, rest];
    }
    return null;
  };

  const maxYear = new Date().getFullYear() + 2;
  const byVin = new Map<string, { row: VehicleInput; line: number }>();
  const skipped: SkippedRow[] = [];

  for (const { record, info: { lines: line } } of records) {
    const vin = (col(record, "vin") ?? "").trim().toUpperCase();
    const split = splitNumber(record);
    if (!fits(record) || split) {
      // A cell is missing, or a comma has no quotes around it: the mileage may stand where the price belongs.
      const cells = record.filter((cell) => !isEmpty(cell)).map((cell) => cell.toUpperCase());
      const what = fits(record) ? `a number split at its comma ("${split![0]}" and "${split![1]}")` : `${record.length} cells instead of ${named}`;
      skipped.push({ line, reason: `${what}, so nothing in this row was used`, vin: [vin, ...cells].find((cell) => LOOKS_LIKE_VIN.test(cell)), cells });
      continue;
    }
    if (!vin) {
      skipped.push({ line, reason: "missing VIN" });
      continue;
    }
    if (vin.length > MAX_VIN) {
      skipped.push({ line, reason: "VIN too long" });
      continue;
    }
    const year = Number(col(record, "year"));
    const make = plainLine(col(record, "make"));
    const model = plainLine(col(record, "model"));
    const problem =
      !Number.isInteger(year) || year < 1950 || year > maxYear ? "invalid year" : !make ? "missing make" : !model ? "missing model" : null;
    if (problem) {
      skipped.push({ line, reason: problem, vin });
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
        price: wholeNumber(col(record, "price"), "dollars"),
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
