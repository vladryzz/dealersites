import { NextResponse, type NextRequest } from "next/server";
import { isCronRequest } from "@/auth/cron";
import { allDealers } from "@/dealers";
import { parseFeed } from "@/inventory/feed";
import { importInventory, recordFailedImport } from "@/inventory/import";
import { getFeedFile } from "@/storage/bucket";
import { recordSuccess } from "@/watch/jobs";
import { watchFromOtherJob } from "@/watch/owner-alert";

export const dynamic = "force-dynamic";
export const maxDuration = 300;

type DealerSummary = { dealer: string; ok: boolean; added: number; updated: number; sold: number; skipped: number; error?: string };

export async function GET(request: NextRequest) {
  if (!isCronRequest(request)) return new NextResponse("Unauthorized", { status: 401 });

  await watchFromOtherJob();

  const dealers: DealerSummary[] = [];
  // Every dealer's result, good or bad, is in the database. A bad one is that dealer's own trouble.
  let isRecorded = true;
  for (const dealer of allDealers()) {
    const startedAt = new Date();
    try {
      const { feedPath, fieldMap, photoSeparator } = dealer.dealercenter;
      const { text, changedAt } = await getFeedFile(feedPath);
      const { rows, skipped } = parseFeed(text, fieldMap, photoSeparator);
      const result = await importInventory(dealer.slug, rows, skipped, changedAt);
      dealers.push({ dealer: dealer.slug, ...result, skipped: skipped.length });
    } catch (e) {
      // Missing file, unreadable CSV, missing column. Other dealers carry on.
      const message = e instanceof Error ? e.message : String(e);
      try {
        await recordFailedImport(dealer.slug, message, startedAt);
      } catch {
        // The failure is still reported in the response below.
        isRecorded = false;
      }
      dealers.push({ dealer: dealer.slug, ok: false, added: 0, updated: 0, sold: 0, skipped: 0, error: message });
    }
  }
  if (isRecorded) await recordSuccess("import-inventory");
  return NextResponse.json({ dealers });
}
