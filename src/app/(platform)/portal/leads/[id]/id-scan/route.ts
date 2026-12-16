import { isSameOrigin } from "@/auth/platform";
import { currentUser } from "@/auth/session";
import { openIdScan } from "@/credit/open";
import { SCAN_FILES, SCAN_HEADERS } from "@/credit/scan-headers";

const STATUS = { missing: 404, deleted: 410, unreadable: 500, unavailable: 503, failed: 503 };

const closed = (state: string, status: number) => Response.json({ state }, { status, headers: SCAN_HEADERS });

/** The decrypted ID scan of a lead. Only by POST, so that no link, prefetch or reload can open one. */
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  if (!isSameOrigin(request)) return closed("forbidden", 403);
  const user = await currentUser();
  if (!user) return closed("signed-out", 401);
  const scan = await openIdScan(user, (await params).id);
  if (scan.state !== "open") return closed(scan.state, STATUS[scan.state]);
  return new Response(new Uint8Array(scan.data), {
    headers: { ...SCAN_HEADERS, "Content-Type": scan.contentType, "Content-Disposition": SCAN_FILES[scan.contentType] },
  });
}
