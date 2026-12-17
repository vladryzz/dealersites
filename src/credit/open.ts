import { dealerScope, type SessionUser } from "@/auth/session";
import { prisma } from "@/db/client";
import type { AccessPart } from "@/generated/prisma/client";
import { isLeadId } from "@/leads/lead-id";
import { DecryptError, decryptPII, isPiiKeyReady } from "./crypto";
import { errorCode } from "./error-code";
import { isExpired } from "./expired";
import type { ScanType } from "./scan";
import type { CreditAppDetails } from "./schema";
import { readIdScan } from "./storage";

// The only code that decrypts an application. Every opening is written down first: who, what and when.
// If that can't be written, nothing is opened.

/** Why nothing is shown. Another dealer's lead is "missing", like one that doesn't exist. */
type Closed = "missing" | "deleted" | "unreadable" | "failed";
/** The details without the whole Social Security number: that one has its own button and its own line in the log. */
export type ShownDetails = Omit<CreditAppDetails, "ssn"> & { ssnLast4: string };
export type OpenedDetails = { state: "open"; details: ShownDetails } | { state: Closed };
export type OpenedSsn = { state: "open"; ssn: string } | { state: Closed };
export type OpenedScan = { state: "open"; contentType: ScanType; data: Buffer } | { state: Closed | "unavailable" };

async function findApplication(user: SessionUser, leadId: unknown) {
  if (!isLeadId(leadId)) return null;
  const lead = await prisma.lead.findFirst({
    where: { id: leadId, ...dealerScope(user) },
    select: { dealerSlug: true, creditApp: { select: { id: true, encrypted: true, idScanKey: true, purgeAfter: true } } },
  });
  return lead?.creditApp ? { ...lead.creditApp, dealerSlug: lead.dealerSlug } : null;
}

const logAccess = (user: SessionUser, creditAppId: string, part: AccessPart) =>
  prisma.creditAppAccess.create({ data: { creditAppId, userId: user.id, part }, select: { id: true } });

/** Only ids and a code: other messages can quote what was being read. */
function note(message: string, creditApp: string | undefined, error: unknown) {
  console.error(message, { creditApp, code: isPiiKeyReady() ? errorCode(error) : "encryption_key" });
}

export async function openDetails(user: SessionUser, leadId: unknown): Promise<OpenedDetails> {
  const opened = await decryptDetails(user, leadId, "DETAILS");
  if (opened.state !== "open") return opened;
  const { ssn, ...details } = opened.details;
  return { state: "open", details: { ...details, ssnLast4: ssn.slice(-4) } };
}

/** The whole Social Security number, for whoever asks for it. */
export async function openSsn(user: SessionUser, leadId: unknown): Promise<OpenedSsn> {
  const opened = await decryptDetails(user, leadId, "SSN");
  return opened.state === "open" ? { state: "open", ssn: opened.details.ssn } : opened;
}

async function decryptDetails(
  user: SessionUser,
  leadId: unknown,
  part: "DETAILS" | "SSN",
): Promise<{ state: "open"; details: CreditAppDetails } | { state: Closed }> {
  let app: Awaited<ReturnType<typeof findApplication>> = null;
  try {
    app = await findApplication(user, leadId);
    if (!app) return { state: "missing" };
    if (isExpired(app)) return { state: "deleted" };
    await logAccess(user, app.id, part);
  } catch (error) {
    note("Credit application not opened", app?.id, error);
    return { state: "failed" };
  }
  try {
    const context = { kind: "credit-app", dealerSlug: app.dealerSlug, creditAppId: app.id } as const;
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
    if (isExpired(app)) return { state: "deleted" };
    if (!app.idScanKey) return { state: "missing" };
    await logAccess(user, app.id, "ID_SCAN");
  } catch (error) {
    note("ID scan not opened", app?.id, error);
    return { state: "failed" };
  }
  try {
    const scan = await readIdScan(app.idScanKey, { dealerSlug: app.dealerSlug, creditAppId: app.id });
    return { state: "open", ...scan };
  } catch (error) {
    note("ID scan can't be read", app.id, error);
    return { state: error instanceof DecryptError || !isPiiKeyReady() ? "unreadable" : "unavailable" };
  }
}
