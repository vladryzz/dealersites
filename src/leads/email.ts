import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { z } from "zod";
import { PLACEHOLDER, type DealerConfig } from "@/dealers/schema";
import { withTimeout } from "./timeout";

/** How long the provider gets to accept one email. */
export const EMAIL_TIMEOUT_MS = 8_000;

export type EmailMessage = {
  /** `Name <address>` */
  from: string;
  to: string[];
  replyTo?: string;
  subject: string;
  text: string;
  /** The provider sends a key once, so repeating an email after an unclear failure is safe for 24 hours. */
  idempotencyKey: string;
};

export type EmailTransport = (message: EmailMessage, signal: AbortSignal) => Promise<{ id: string }>;

/** Why an email was not accepted, as a short code that is safe to log and store. */
export class EmailFailure extends Error {
  /** A short hiccup, worth another try right away. */
  readonly retryNow: boolean;
  /** The provider may have accepted the email all the same. */
  readonly mayHaveGone: boolean;
  /** Too many requests at once, so the other try should come a moment later. */
  readonly isBusy: boolean;

  constructor(readonly reason: string, { retryNow = false, mayHaveGone = false, isBusy = false } = {}) {
    super(reason);
    this.retryNow = retryNow;
    this.mayHaveGone = mayHaveGone;
    this.isBusy = isBusy;
  }
}

/** "lead/abc/reply" -> "lead-abc-reply". Resend's tags take letters, digits, "_" and "-" only. */
const asName = (idempotencyKey: string) => idempotencyKey.replace(/[^\w-]+/g, "-");

/** https://resend.com/docs/api-reference/emails/send-email and https://resend.com/docs/dashboard/emails/tags */
const throughResend =
  (apiKey: string): EmailTransport =>
  async (message, signal) => {
    let response: Response;
    try {
      response = await fetch("https://api.resend.com/emails", {
        method: "POST",
        headers: {
          Authorization: `Bearer ${apiKey}`,
          "Content-Type": "application/json",
          "Idempotency-Key": message.idempotencyKey,
          "User-Agent": "lead-mailer/1.0", // Resend refuses requests without one
        },
        body: JSON.stringify({
          from: message.from,
          to: message.to,
          reply_to: message.replyTo,
          subject: message.subject,
          text: message.text,
          // Comes back with whatever Resend reports about this email (webhook.ts).
          tags: [{ name: "email", value: asName(message.idempotencyKey) }],
        }),
        signal,
      });
    } catch {
      throw new EmailFailure("network", { retryNow: true, mayHaveGone: true });
    }
    const { status } = response;
    // Only the status: the body can quote an address.
    if (status >= 500) throw new EmailFailure(`resend_${status}`, { retryNow: true, mayHaveGone: true });
    if (status === 429) throw new EmailFailure("resend_429", { retryNow: true, isBusy: true });
    // 409: an email with this key is being sent, or was sent with another text.
    if (!response.ok) throw new EmailFailure(`resend_${status}`, { mayHaveGone: status === 409 });

    const id = await response.json().then((body) => body?.id, () => undefined);
    if (typeof id !== "string") throw new EmailFailure("bad_response", { mayHaveGone: true });
    return { id };
  };

/** Writes each email to a file, to read without an email account. Like the provider, once per key. */
const toFile: EmailTransport = async (message) => {
  // `next start` in the e2e run counts as production too, which is what E2E_BUILD is for.
  const isE2e = process.env.E2E_BUILD === "1";
  if (process.env.VERCEL || (process.env.NODE_ENV === "production" && !isE2e)) {
    throw new EmailFailure("file_transport_in_production");
  }
  const folder = path.join(process.cwd(), isE2e ? ".emails-e2e" : ".emails");
  const id = asName(message.idempotencyKey);
  const headers = [
    `From: ${message.from}`,
    `To: ${message.to.join(", ")}`,
    message.replyTo && `Reply-To: ${message.replyTo}`,
    `Subject: ${message.subject}`,
  ];
  await mkdir(folder, { recursive: true });
  await writeFile(path.join(folder, `${id}.txt`), `${headers.filter(Boolean).join("\n")}\n\n${message.text}\n`, {
    flag: "wx",
  }).catch((error: NodeJS.ErrnoException) => {
    if (error.code !== "EEXIST") throw error;
  });
  return { id };
};

const usesFiles = () => process.env.EMAIL_TRANSPORT === "file";

let testTransport: EmailTransport | null = null;
/** For tests: sends through `transport` instead, until it is set back to null. */
export function setEmailTransport(transport: EmailTransport | null): void {
  testTransport = transport;
}

function currentTransport(): EmailTransport {
  if (testTransport) return testTransport;
  if (usesFiles()) return toFile;
  if (process.env.EMAIL_TRANSPORT) throw new EmailFailure("unknown_transport");
  if (!process.env.RESEND_API_KEY) throw new EmailFailure("no_transport");
  return throughResend(process.env.RESEND_API_KEY);
}

export const isEmailAddress = (address: string) => z.regexes.email.test(address);

/**
 * An address from a dealer's config. With the file mailbox, PLACEHOLDER_EMAIL stands in for one the
 * owner has not supplied yet, so every email can be read locally.
 */
export function dealerAddress(address: string): string {
  return (address === PLACEHOLDER && usesFiles() && process.env.PLACEHOLDER_EMAIL) || address;
}

/** Where the dealer wants to be alerted. One bad address doesn't keep an email from the good ones. */
export function alertAddresses(dealer: DealerConfig): string[] {
  const addresses = dealer.notifyEmails.map(dealerAddress);
  const usable = addresses.filter(isEmailAddress);
  if (usable.length > 0 && usable.length < addresses.length) {
    console.warn("Alert address skipped:", { dealer: dealer.slug, code: "invalid_address" });
  }
  return usable.length > 0 ? usable : addresses;
}

/** `A&A MOTOR PDX <sales@example.com>`, on the dealer's own sending domain or else the platform's. */
export function fromAddress(dealer: DealerConfig): string {
  const domain = dealer.sendingDomain || process.env.PLATFORM_SENDING_DOMAIN;
  if (!domain) throw new EmailFailure("missing_sending_domain");
  const name = /^[\p{L}\d &'-]+$/u.test(dealer.name) ? dealer.name : `"${dealer.name.replace(/["\\]/g, "\\$&")}"`;
  return `${name} <sales@${domain}>`;
}

/** For emails to the owner, which no dealer sends. */
export function ownerFromAddress(): string {
  const domain = process.env.PLATFORM_SENDING_DOMAIN;
  if (!domain) throw new EmailFailure("missing_sending_domain");
  return `Dealer Sites <alerts@${domain}>`;
}

function checkAddress(address: string): void {
  if (address.includes(PLACEHOLDER)) throw new EmailFailure("placeholder_address");
  if (!isEmailAddress(address)) throw new EmailFailure("invalid_address");
}

/** Sends one email, or fails with an EmailFailure, at the latest after EMAIL_TIMEOUT_MS. */
export async function sendEmail(message: EmailMessage): Promise<{ id: string }> {
  const to = message.to.map(dealerAddress);
  const replyTo = message.replyTo && dealerAddress(message.replyTo);
  const lines = [message.from, message.subject, ...to, replyTo ?? ""];
  if (lines.some((line) => /[\p{Cc}\p{Zl}\p{Zp}]/u.test(line))) throw new EmailFailure("line_break");
  if (to.length === 0) throw new EmailFailure("no_recipient");
  checkAddress(/<([^<>]+)>$/.exec(message.from)?.[1] ?? "");
  to.forEach(checkAddress);
  if (replyTo) checkAddress(replyTo);

  const transport = currentTransport();
  try {
    return await withTimeout(
      EMAIL_TIMEOUT_MS,
      () => new EmailFailure("timeout", { retryNow: true, mayHaveGone: true }),
      (signal) => transport({ ...message, to, replyTo }, signal),
    );
  } catch (error) {
    // Anything unexpected becomes a code as well: its message could hold personal details.
    throw error instanceof EmailFailure ? error : new EmailFailure("transport_error", { mayHaveGone: true });
  }
}
