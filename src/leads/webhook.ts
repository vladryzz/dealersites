import { createHmac, timingSafeEqual } from "node:crypto";
import type { DeliveryProblem } from "@/generated/prisma/client";

// What Resend tells us about emails it accepted. It signs with Svix:
// https://resend.com/docs/webhooks/verify-webhooks-requests
// https://docs.svix.com/receiving/verifying-payloads/how-manual

/** As in Svix's own libraries: https://docs.svix.com/receiving/verifying-payloads/why */
const TOLERANCE_MS = 5 * 60_000;
const MIN_KEY_BYTES = 16;

/** The key in RESEND_WEBHOOK_SECRET, or null if there is no usable one. */
export function webhookKey(): Buffer | null {
  const key = Buffer.from((process.env.RESEND_WEBHOOK_SECRET ?? "").trim().replace(/^whsec_/, ""), "base64");
  return key.length >= MIN_KEY_BYTES ? key : null;
}

/** Whether Resend signed exactly these bytes within the last minutes. */
export function isSigned(key: Buffer, headers: Headers, body: Buffer, now = Date.now()): boolean {
  const id = headers.get("svix-id");
  const timestamp = headers.get("svix-timestamp");
  if (!id || !timestamp || !/^\d{1,12}$/.test(timestamp) || Math.abs(now - Number(timestamp) * 1000) > TOLERANCE_MS) return false;
  const expected = createHmac("sha256", key).update(`${id}.${timestamp}.`).update(body).digest();
  // Several while the secret is being changed.
  return (headers.get("svix-signature") ?? "").split(" ").some((entry) => {
    const [version, signature] = entry.split(",");
    const given = Buffer.from(signature ?? "", "base64");
    return version === "v1" && given.length === expected.length && timingSafeEqual(given, expected);
  });
}

/** https://resend.com/docs/webhooks/event-types. A delayed delivery is still being tried, so it isn't here. */
const PROBLEMS = new Map<unknown, DeliveryProblem>([
  ["email.bounced", "BOUNCED"],
  ["email.failed", "FAILED"],
  ["email.suppressed", "SUPPRESSED"],
  ["email.complained", "COMPLAINED"],
]);

export type ProblemReport = {
  problem: DeliveryProblem;
  emailId: string;
  /** What we named the email when we sent it (email.ts). */
  tag: string | null;
};

/** The little we need of an event, or null if it isn't about a problem. The rest holds addresses and subjects. */
export function readReport(body: Buffer): ProblemReport | null {
  let event: { type?: unknown; data?: { email_id?: unknown; tags?: { email?: unknown } | null } | null } | null;
  try {
    event = JSON.parse(body.toString("utf8"));
  } catch {
    return null;
  }
  const problem = PROBLEMS.get(event?.type);
  const emailId = event?.data?.email_id;
  const tag = event?.data?.tags?.email;
  if (!problem || typeof emailId !== "string" || !/^[\w/-]{1,200}$/.test(emailId)) return null;
  return { problem, emailId, tag: typeof tag === "string" ? tag : null };
}
