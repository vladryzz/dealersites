import { prisma } from "@/db/client";
import { takeLock } from "@/db/lock";
import { DUPLICATE, type SkippedRow, type VehicleInput } from "./feed";
import { vehicleTitle } from "./format";

export type ImportResult = { ok: boolean; added: number; updated: number; sold: number; error?: string };

/** A feed with fewer usable rows than this share of the listed count is treated as broken. */
const MIN_FEED_SHARE = 0.5;

/** An import takes a few seconds. This one is worth the wait, because the next comes in 3 hours. */
const LOCK_PATIENCE_MS = 20_000;

const COMPARED = [
  "stockNumber", "year", "make", "model", "trim", "price", "mileage", "bodyType",
  "drivetrain", "transmission", "fuel", "exteriorColor", "description",
] as const;

function changed(existing: VehicleInput & { status: string }, next: VehicleInput): boolean {
  return (
    existing.status !== "LISTED" ||
    COMPARED.some((k) => existing[k] !== next[k]) ||
    existing.photos.join("|") !== next.photos.join("|")
  );
}

/** So many skipped rows are kept, for the owner's page. */
const MAX_SKIPPED_ROWS = 50;

/** A skipped row as an ImportRun has it. `car`: the name of the car, if we know it. */
export type StoredRow = { line: number; reason: string; vin: string | null; car?: string | null };

/** The VIN of the known car that a row is about, also if its cells have shifted. */
const knownVin = ({ vin, cells = [] }: SkippedRow, known: Map<string, unknown>) => [vin, ...cells].find((text) => text && known.has(text));

/** What the cars of a file lack, for its ImportRun. `known`: the dealer's cars by VIN. */
function gapsOf(rows: VehicleInput[], skipped: SkippedRow[], known: Map<string, Parameters<typeof vehicleTitle>[0]>) {
  const stored = (row: SkippedRow): StoredRow => {
    const vin = knownVin(row, known) ?? row.vin ?? null;
    const car = vin && known.get(vin);
    return { line: row.line, reason: row.reason, vin, car: car ? vehicleTitle(car) : null };
  };
  return {
    skipped: skipped.filter(({ reason }) => reason !== DUPLICATE).length,
    skippedRows: skipped.slice(0, MAX_SKIPPED_ROWS).map(stored),
    noPrice: rows.filter(({ price }) => price === 0).length,
    noMileage: rows.filter(({ mileage }) => mileage === 0).length,
    noPhoto: rows.filter(({ photos }) => photos.length === 0).length,
  };
}

class Rejected extends Error {}

async function record(dealerSlug: string, startedAt: Date, rows: number, result: ImportResult, gaps?: ReturnType<typeof gapsOf>): Promise<void> {
  await prisma.importRun.create({
    data: {
      dealerSlug,
      startedAt,
      finishedAt: new Date(),
      ok: result.ok,
      rows,
      added: result.added,
      updated: result.updated,
      sold: result.sold,
      error: result.error?.slice(0, 1000) ?? null,
      ...gaps,
    },
  });
}

/** Records a run that failed before there were rows to import (missing file, unreadable CSV). */
export async function recordFailedImport(dealerSlug: string, error: string, startedAt = new Date()): Promise<ImportResult> {
  const result = { ok: false, added: 0, updated: 0, sold: 0, error };
  await record(dealerSlug, startedAt, 0, result);
  return result;
}

/**
 * Applies a feed to one dealer's inventory in a single transaction and records an ImportRun.
 * A feed with no rows, or fewer than half the currently listed count, is rejected and nothing changes.
 * Listed cars missing from the feed become SOLD, except those whose VIN stands in a row that was `skipped`: they
 * are probably still on the lot. They keep everything but their price, which is the row's if it can be read and
 * "Call for price" if not, or if the row's cells may have shifted: we must not go on asking an old one.
 * `fileChangedAt`: when the feed's file was last written, to notice one that has stopped coming.
 */
export async function importInventory(
  dealerSlug: string,
  rows: VehicleInput[],
  skipped: SkippedRow[] = [],
  fileChangedAt: Date | null = null,
): Promise<ImportResult> {
  const startedAt = new Date();
  let byVin = new Map<string, Awaited<ReturnType<typeof prisma.vehicle.findMany>>[number]>();
  try {
    const result = await prisma.$transaction(
      async (tx) => {
        // One import per dealer at a time, so overlapping runs can't fight over the same rows.
        if (!(await takeLock(tx, `import-inventory:${dealerSlug}`, LOCK_PATIENCE_MS))) {
          throw new Rejected("Another import of this dealer is still running; inventory left as is");
        }

        const existing = await tx.vehicle.findMany({ where: { dealerSlug } });
        byVin = new Map(existing.map((v) => [v.vin, v]));
        const listedCount = existing.filter((v) => v.status === "LISTED").length;
        if (rows.length === 0) throw new Rejected("Feed has no usable rows; inventory left as is");
        if (rows.length < listedCount * MIN_FEED_SHARE) {
          throw new Rejected(
            `Feed has ${rows.length} usable rows but ${listedCount} vehicles are listed (under 50%); inventory left as is`,
          );
        }

        const now = new Date();
        const feedVins = new Set(rows.map((r) => r.vin));
        const keep = new Map<string, number>();
        for (const row of skipped) {
          const vin = knownVin(row, byVin);
          if (vin && !feedVins.has(vin)) keep.set(vin, row.price ?? 0);
        }
        let added = 0;
        let updated = 0;

        const fresh = rows.filter((r) => !byVin.has(r.vin));
        if (fresh.length) {
          await tx.vehicle.createMany({
            data: fresh.map((r) => ({ ...r, dealerSlug, firstSeenAt: now, lastSeenAt: now })),
          });
          added = fresh.length;
        }
        for (const row of rows) {
          const old = byVin.get(row.vin);
          if (!old) continue;
          if (changed(old, row)) updated++;
          await tx.vehicle.update({
            where: { id: old.id },
            data: { ...row, status: "LISTED", soldAt: null, lastSeenAt: now },
          });
        }

        for (const { id, vin, status, price } of existing) {
          const readable = keep.get(vin);
          if (status !== "LISTED" || readable === undefined || readable === price) continue;
          await tx.vehicle.update({ where: { id }, data: { price: readable } });
          updated++;
        }

        const toSell = existing.filter((v) => v.status === "LISTED" && !feedVins.has(v.vin) && !keep.has(v.vin));
        if (toSell.length) {
          await tx.vehicle.updateMany({
            where: { id: { in: toSell.map((v) => v.id) } },
            data: { status: "SOLD", soldAt: now },
          });
        }

        const ok = { ok: true, added, updated, sold: toSell.length };
        await tx.importRun.create({
          data: { dealerSlug, startedAt, fileChangedAt, finishedAt: new Date(), ok: true, rows: rows.length, added, updated, sold: toSell.length, ...gapsOf(rows, skipped, byVin) },
        });
        return ok;
      },
      { timeout: 60_000 },
    );
    return result;
  } catch (e) {
    const failed = { ok: false, added: 0, updated: 0, sold: 0, error: e instanceof Error ? e.message : String(e) };
    await record(dealerSlug, startedAt, rows.length, failed, gapsOf(rows, skipped, byVin));
    return failed;
  }
}
