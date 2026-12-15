import { createHash, timingSafeEqual } from "node:crypto";
import { NextResponse, type NextRequest } from "next/server";
import { allDealers } from "@/dealers";
import { parseFeed } from "@/inventory/feed";
import { importInventory, recordFailedImport } from "@/inventory/import";
import { getObjectText } from "@/storage/bucket";

export const dynamic = "force-dynamic";

/** Constant-time check of `Authorization: Bearer ${CRON_SECRET}`. An unset or empty secret refuses all. */
function authorized(request: NextRequest): boolean {
  const secret = process.env.CRON_SECRET;
  if (!secret) return false;
  const digest = (s: string) => createHash("sha256").update(s).digest();
  return timingSafeEqual(digest(request.headers.get("authorization") ?? ""), digest(`Bearer ${secret}`));
}

type DealerSummary = { dealer: string; ok: boolean; added: number; updated: number; sold: number; skipped: number; error?: string };

export async function GET(request: NextRequest) {
  if (!authorized(request)) return new NextResponse("Unauthorized", { status: 401 });

  const dealers: DealerSummary[] = [];
  for (const dealer of allDealers()) {
    const startedAt = new Date();
    try {
      const { feedPath, fieldMap } = dealer.dealercenter;
      const { rows, skipped } = parseFeed(await getObjectText(feedPath), fieldMap);
      // A row we could not use but whose VIN we could read is still on the lot: don't mark it sold.
      const preserve = skipped.flatMap((s) => (s.vin ? [s.vin] : []));
      const result = await importInventory(dealer.slug, rows, preserve);
      dealers.push({ dealer: dealer.slug, ...result, skipped: skipped.length });
    } catch (e) {
      // Missing file, unreadable CSV, missing column. Other dealers carry on.
      const message = e instanceof Error ? e.message : String(e);
      try {
        await recordFailedImport(dealer.slug, message, startedAt);
      } catch {
        // The failure is still reported in the response below.
      }
      dealers.push({ dealer: dealer.slug, ok: false, added: 0, updated: 0, sold: 0, skipped: 0, error: message });
    }
  }
  return NextResponse.json({ dealers });
}
