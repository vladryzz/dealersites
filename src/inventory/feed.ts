import { parse } from "csv-parse/sync";
import type { BodyType } from "@/generated/prisma/client";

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
};

export type ParsedFeed = { rows: VehicleInput[]; skipped: SkippedRow[] };

/** Our field names. The dealer's fieldMap says which feed column holds each one. */
const REQUIRED_FIELDS = ["vin", "year", "make", "model", "price"] as const;

export function mapBodyType(raw: string): BodyType {
  const s = raw.toLowerCase();
  if (/pickup|truck/.test(s)) return "TRUCK";
  if (/suv|sport utility|crossover/.test(s)) return "SUV";
  if (/van/.test(s)) return "VAN";
  if (/sedan|coupe|hatch|convertible|wagon|car/.test(s)) return "CAR";
  return "OTHER";
}

function text(value: string | undefined): string | null {
  const t = value?.trim();
  return t ? t : null;
}

/** "$12,500.60" -> 12501. Anything unreadable or negative is 0. */
function wholeNumber(value: string | undefined): number {
  const n = Number((value ?? "").replace(/[$,\s]/g, ""));
  return Number.isFinite(n) && n > 0 ? Math.round(n) : 0;
}

function photoUrls(value: string | undefined): string[] {
  return (value ?? "")
    .split("|")
    .map((p) => p.trim())
    .filter((p) => {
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
export function parseFeed(csv: string, fieldMap: Record<string, string>): ParsedFeed {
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
    const year = Number(col(record, "year"));
    const make = text(col(record, "make"));
    const model = text(col(record, "model"));
    const problem =
      !Number.isInteger(year) || year < 1950 || year > maxYear ? "invalid year" : !make ? "missing make" : !model ? "missing model" : null;
    if (problem) {
      skipped.push({ line, reason: problem, vin });
      continue;
    }

    const previous = byVin.get(vin);
    if (previous) skipped.push({ line: previous.line, reason: "duplicate VIN (later row used)", vin });
    byVin.set(vin, {
      line,
      row: {
        vin,
        stockNumber: text(col(record, "stockNumber")) ?? "",
        year,
        make: make!,
        model: model!,
        trim: text(col(record, "trim")),
        price: wholeNumber(col(record, "price")),
        mileage: wholeNumber(col(record, "mileage")),
        bodyType: mapBodyType(col(record, "bodyStyle") ?? ""),
        drivetrain: text(col(record, "drivetrain")),
        transmission: text(col(record, "transmission")),
        fuel: text(col(record, "fuel")),
        exteriorColor: text(col(record, "exteriorColor")),
        description: text(col(record, "description")),
        photos: photoUrls(col(record, "photos")),
      },
    });
  }

  skipped.sort((a, b) => a.line - b.line);
  return { rows: [...byVin.values()].map((v) => v.row), skipped };
}
