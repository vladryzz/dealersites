import { createHmac } from "node:crypto";
import { NextRequest } from "next/server.js"; // with its ending, so that Playwright finds it too

export const WEBHOOK_SECRET = `whsec_${Buffer.alloc(24, "test-only").toString("base64")}`;

type Options = { secret?: string; id?: string; at?: number; headers?: Record<string, string | null>; raw?: string };

type Bounce = { type: string; subType: string; message: string };

/** An event as Resend sends it, with addresses and a subject that must never be kept. */
export const event = (type: string, emailId: string, tag?: string) => ({
  type,
  created_at: new Date().toISOString(),
  data: {
    email_id: emailId, from: "A&A MOTOR PDX <sales@platform.example.com>", to: ["leaky@example.com"], subject: "Leaky subject",
    ...(tag && { tags: { email: tag } }),
    bounce: type === "email.bounced" ? ({ type: "Permanent", subType: "General", message: "Leaky message" } as Bounce) : undefined,
  },
});

/** A request to the webhook, as the middleware passes it on. Signed as documented at docs.svix.com. */
export function signed(body: unknown, { secret = WEBHOOK_SECRET, id = "msg_1", at = Date.now(), headers = {}, raw }: Options = {}) {
  const text = raw ?? JSON.stringify(body);
  const timestamp = String(Math.floor(at / 1000));
  const signature = createHmac("sha256", Buffer.from(secret.replace("whsec_", ""), "base64")).update(`${id}.${timestamp}.${text}`).digest("base64");
  const all = new Headers({ "x-platform-path": "/api/webhooks/resend", "svix-id": id, "svix-timestamp": timestamp, "svix-signature": `v1,${signature}` });
  for (const [name, value] of Object.entries(headers)) {
    if (value === null) all.delete(name);
    else all.set(name, value);
  }
  return new NextRequest("https://app.platform.example.com/api/webhooks/resend", { method: "POST", body: text, headers: all });
}
