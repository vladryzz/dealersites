"use server";

import { createHash, randomUUID } from "node:crypto";
import { after } from "next/server";
import { currentDealer, type DealerConfig } from "@/dealers";
import { botSuspicion } from "@/leads/bot-check";
import { answerEarly, BAD_KEY, saveOnce, unconfirmed, type SaveResult, type SentForm } from "@/leads/save";
import { visitorKey } from "@/visitor/key";
import { encryptPII, isPiiKeyReady, keyedHash } from "./crypto";
import { errorCode } from "./error-code";
import { noteFailedApplication, SCAN_FAILURE } from "./failures";
import { MAX_SCAN_BYTES, SCAN_ERRORS, scanType, type ScanType } from "./scan";
import { authorizationText, dealerToday, parseCreditApp, type CreditAppDetails, type CreditAppInput } from "./schema";
import { discardUpload, storeIdScan } from "./storage";

/** Errors are fixed texts by field name. They never repeat a value, because some values are secrets. */
type SubmitResult = { ok: true; leadId: string; held: boolean } | { ok: false; errors: Record<string, string> };

const KEEP_DAYS = 90;
const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * Saves a credit application for the dealer whose site this is: name, email and phone on a lead, all
 * the rest encrypted. Without a working encryption key nothing is accepted.
 */
export async function submitCreditApp(input: CreditAppInput): Promise<SubmitResult> {
  const dealer = await currentDealer();
  if (!isPiiKeyReady()) {
    console.error("Credit application refused", { dealer: dealer.slug, code: "encryption_key" });
    after(() => noteFailedApplication(dealer.slug, "encryption_key"));
    const form = `We can't take applications online right now. Nothing was saved. Please call us at ${dealer.phone}.`;
    return { ok: false, errors: { form } };
  }
  try {
    return await submit(input, dealer);
  } catch (error) {
    console.error("Credit application failed", { dealer: dealer.slug, code: errorCode(error) });
    after(() => noteFailedApplication(dealer.slug, "error"));
    return { ok: false, errors: unconfirmed(dealer) };
  }
}

async function submit(input: CreditAppInput, dealer: DealerConfig): Promise<SubmitResult> {
  const sentAt = new Date();
  // Never a reason to refuse an application: without such a car it is saved without one.
  const vehicleId = typeof input?.vehicleId === "string" && /^\w{1,64}$/.test(input.vehicleId) ? input.vehicleId : null;
  const authorization = authorizationText(dealer.name);
  const app = parseCreditApp(input, { today: dealerToday(dealer.timeZone), authorization });
  const scan = await readScan(input?.idScan);
  if ("errors" in app || "error" in scan) {
    const errors = "errors" in app ? app.errors : {};
    return {
      ok: false,
      errors: { ...errors, ...(errors.idempotencyKey && BAD_KEY), ...("error" in scan && { idScan: scan.error }) },
    };
  }

  const { contact, details } = app;
  const scanHash = scan.file && createHash("sha256").update(scan.file.bytes).digest("hex");
  const form: SentForm = {
    dealer,
    sentAt,
    formKey: app.idempotencyKey,
    contentHash: keyedHash(JSON.stringify([contact, details, scanHash, ...(vehicleId ? [vehicleId] : [])])),
    email: contact.email,
    suspicion: botSuspicion({ website: input.website, token: input.formToken }, dealer.slug),
    visitorKey: await visitorKey(dealer.slug),
  };
  const answer = await answerEarly(form);
  if (answer) return submitResult(answer);

  const creditAppId = randomUUID();
  const owner = { dealerSlug: dealer.slug, creditAppId };
  const idScanKey = scan.file && `id-scans/${dealer.slug}/${creditAppId}`;
  if (scan.file && idScanKey) {
    try {
      await storeIdScan(idScanKey, owner, scan.file.bytes, scan.file.contentType);
    } catch (error) {
      // It may have arrived all the same. Its note stays, so the purge deletes it.
      console.error("ID scan could not be stored", { dealer: dealer.slug, code: errorCode(error) });
      after(() => noteFailedApplication(dealer.slug, SCAN_FAILURE));
      return { ok: false, errors: { scanUpload: "We could not store your ID photo, so nothing was sent." } };
    }
  }

  const now = Date.now();
  const stored: CreditAppDetails = {
    ...details,
    authorization: { text: details.authorization, agreedAt: new Date(now).toISOString() },
  };
  const encrypted = encryptPII(stored, { kind: "credit-app", ...owner });
  const { result, isNew, settled, wasSaved } = await saveOnce(form, async (tx) => {
    // Fails if the purge took the upload for a stray one.
    if (idScanKey) await tx.idScanUpload.delete({ where: { key: idScanKey } });
    const vehicle = vehicleId && (await tx.vehicle.findFirst({ where: { id: vehicleId, dealerSlug: dealer.slug }, select: { id: true } }));
    return {
      type: "FINANCE",
      ...contact,
      vehicleId: vehicle ? vehicle.id : undefined,
      creditApp: { create: { id: creditAppId, encrypted, idScanKey, purgeAfter: new Date(now + KEEP_DAYS * DAY_MS) } },
    };
  });
  if (idScanKey && !isNew) {
    // Does nothing if the application was saved after all.
    const discard = () =>
      discardUpload(idScanKey).then(() => {}, (error) => {
        console.error("ID scan left for the purge", { creditApp: creditAppId, code: errorCode(error) });
      });
    // The database is slow or gone, and the visitor has waited long enough. An application that is still
    // being saved needs its scan. Should the host stop us first, the purge deletes what nobody holds.
    if (settled) after(() => settled.then(discard));
    else await discard();
  }
  if (wasSaved) {
    after(async () => {
      if (!(await wasSaved())) await noteFailedApplication(dealer.slug, "error");
    });
  }
  return submitResult(result);
}

const submitResult = (result: SaveResult): SubmitResult =>
  result.ok ? { ok: true, leadId: result.lead.id, held: result.lead.heldReason !== null } : result;

type Scan = { file?: { bytes: Buffer; contentType: ScanType } } | { error: string };

/** The ID scan, if there is one, checked by what it holds and not by its name or type. */
async function readScan(file: unknown): Promise<Scan> {
  if (file === undefined || file === null) return {};
  if (!(file instanceof Blob)) return { error: SCAN_ERRORS.wrongType };
  if (file.size > MAX_SCAN_BYTES) return { error: SCAN_ERRORS.tooLarge };
  const bytes = Buffer.from(await file.arrayBuffer());
  const contentType = scanType(bytes);
  return contentType ? { file: { bytes, contentType } } : { error: SCAN_ERRORS.wrongType };
}
