import { dealerScope, type SessionUser } from "@/auth/session";
import { prisma } from "@/db/client";
import type { AccessPart } from "@/generated/prisma/client";
import { isLeadId } from "@/leads/lead-id";
import { DecryptError, decryptPII, isPiiKeyReady } from "./crypto";
import { errorCode } from "./error-code";
import type { ScanType } from "./scan";
import type { CreditAppDetails } from "./schema";
import { readIdScan } from "./storage";

// The only code that decrypts an application. Every opening is written down first: who, what and when.
// If that can't be written, nothing is opened.

/** Why nothing is shown. Another dealer's lead is "missing", like one that doesn't exist. */
type Closed = "missing" | "deleted" | "unreadable" | "failed";
export type OpenedDetails = { state: "open"; details: CreditAppDetails } | { state: Closed };
export type OpenedScan = { state: "open"; contentType: ScanType; data: Buffer } | { state: Closed | "unavailable" };

const findApplication = async (user: SessionUser, leadId: unknown) =>
  isLeadId(leadId)
    ? prisma.creditApp.findFirst({
        where: { lead: { id: leadId, ...dealerScope(user) } },
        select: { id: true, encrypted: true, idScanKey: true, lead: { select: { dealerSlug: true } } },
      })
    : null;

const logAccess = (user: SessionUser, creditAppId: string, part: AccessPart) =>
  prisma.creditAppAccess.create({ data: { creditAppId, userId: user.id, part }, select: { id: true } });

/** Only ids and a code: other messages can quote what was being read. */
function note(message: string, creditApp: string | undefined, error: unknown) {
  console.error(message, { creditApp, code: isPiiKeyReady() ? errorCode(error) : "encryption_key" });
}

export async function openDetails(user: SessionUser, leadId: unknown): Promise<OpenedDetails> {
  let app: Awaited<ReturnType<typeof findApplication>> = null;
  try {
    app = await findApplication(user, leadId);
    if (!app) return { state: "missing" };
    if (app.encrypted === "") return { state: "deleted" };
    await logAccess(user, app.id, "DETAILS");
  } catch (error) {
    note("Credit application not opened", app?.id, error);
    return { state: "failed" };
  }
  try {
    const context = { kind: "credit-app", dealerSlug: app.lead.dealerSlug, creditAppId: app.id } as const;
    return { state: "open", details: decryptPII<CreditAppDetails>(app.encrypted, context) };
  } catch (error) {
    note("Credit application can't be decrypted", app.id, error);
    return { state: "unreadable" };
  }
}

export async function openIdScan(user: SessionUser, leadId: unknown): Promise<OpenedScan> {
  let app: Awaited<ReturnType<typeof findApplication>> = null;
  try {
    app = await findApplication(user, leadId);
    if (!app) return { state: "missing" };
    // Its time is up as well, even if it couldn't be deleted yet.
    if (app.encrypted === "") return { state: "deleted" };
    if (!app.idScanKey) return { state: "missing" };
    await logAccess(user, app.id, "ID_SCAN");
  } catch (error) {
    note("ID scan not opened", app?.id, error);
    return { state: "failed" };
  }
  try {
    const scan = await readIdScan(app.idScanKey, { dealerSlug: app.lead.dealerSlug, creditAppId: app.id });
    return { state: "open", ...scan };
  } catch (error) {
    note("ID scan can't be read", app.id, error);
    return { state: error instanceof DecryptError || !isPiiKeyReady() ? "unreadable" : "unavailable" };
  }
}
