import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { prisma } from "@/db/client";
import type { Lead } from "@/generated/prisma/client";
import { EmailFailure, setEmailTransport } from "@/leads/email";
import { isSigned, webhookKey } from "@/leads/webhook";
import { resetDb } from "./helpers/db";
import { FakeProvider } from "./helpers/email";
import { makeLead } from "./helpers/leads";
import { consoleOf } from "./helpers/request";
import { event, signed, WEBHOOK_SECRET } from "./helpers/webhook";

// What becomes of an email after the provider took it.

const after = vi.hoisted(() => vi.fn<(task: () => Promise<unknown>) => void>());
vi.mock("next/server", async (original) => ({ ...(await original<object>()), after }));
vi.mock("@/dealers/aamotorpdx", async (original) => {
  const { aamotorpdx } = await original<typeof import("@/dealers/aamotorpdx")>();
  const dealercenter = { ...aamotorpdx.dealercenter, leadEmail: "adf@dealercenter.example.com" };
  return { aamotorpdx: { ...aamotorpdx, dealercenter, notifyEmails: ["sales@dealer.example.com"] } };
});
const { POST } = await import("@/app/api/webhooks/resend/route");
const { processLead } = await import("@/leads/process");
const { sendDueNotices } = await import("@/leads/notice");

const runAfter = async () => {
  for (const [task] of after.mock.calls.splice(0)) await task();
};
/** The event arrives, and what follows the response is done. */
async function arrives(...args: Parameters<typeof signed>): Promise<number> {
  const response = await POST(signed(...args));
  expect(await response.text()).toBe("");
  await runAfter();
  return response.status;
}
const sentLead = (extra: Parameters<typeof makeLead>[0] = {}) =>
  makeLead({
    firstName: "Leaky", lastName: "Shopper", email: "leaky@example.com", phone: "503-555-0147", message: "Leaky message",
    createdAt: new Date("2026-12-15T22:41:00Z"), replyEmailId: "r-1", adfEmailId: "d-1", alertEmailId: "a-1", ...extra,
  });
const again = ({ id }: Lead) => prisma.lead.findUniqueOrThrow({ where: { id } });

let provider: FakeProvider;
beforeEach(async () => {
  await resetDb();
  after.mockReset();
  provider = new FakeProvider();
  setEmailTransport(provider.send);
  vi.stubEnv("PLATFORM_SENDING_DOMAIN", "platform.example.com");
  vi.stubEnv("RESEND_WEBHOOK_SECRET", WEBHOOK_SECRET);
  vi.stubEnv("AI_REPLIES", "off");
});
afterEach(() => {
  setEmailTransport(null);
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe("the signature", () => {
  test("the example in the documentation is valid", () => {
    vi.stubEnv("RESEND_WEBHOOK_SECRET", "whsec_plJ3nmyCDGBKInavdOK15jsl");
    const headers = new Headers({
      "svix-id": "msg_loFOjxBNrRLzqYUf", "svix-timestamp": "1731705121",
      "svix-signature": "v1,rAvfW3dJ/X/qxhsaXPOyyCGmRKsaKWcsNccKXlIktD0=",
    });
    const body = Buffer.from('{"event_type":"ping","data":{"success":true}}');
    expect(isSigned(webhookKey()!, headers, body, 1731705121_000)).toBe(true);
    expect(isSigned(webhookKey()!, headers, Buffer.from(`${body} `), 1731705121_000)).toBe(false);
  });

  const MINUTE = 60_000;
  const other = `whsec_${Buffer.alloc(24, "other").toString("base64")}`;
  const bounced = event("email.bounced", "r-1");
  test.each<[string, Parameters<typeof signed>[1]]>([
    ["of another secret", { secret: other }],
    ["missing", { headers: { "svix-signature": null } }],
    ["without its id", { headers: { "svix-id": null } }],
    ["of another id", { headers: { "svix-id": "msg_2" } }],
    ["without a time", { headers: { "svix-timestamp": null } }],
    ["with another time", { headers: { "svix-timestamp": String(Math.floor(Date.now() / 1000) - 60) } }],
    ["with something that is no time", { headers: { "svix-timestamp": "NaN" } }],
    ["more than 5 minutes old", { at: Date.now() - 5.1 * MINUTE }],
    ["more than 5 minutes early", { at: Date.now() + 5.1 * MINUTE }],
    ["empty", { headers: { "svix-signature": "" } }],
    ["of no length", { headers: { "svix-signature": "v1," } }],
    ["of another version only", { headers: { "svix-signature": "v2,AAAA" } }],
  ])("one %s changes nothing", async (_, options) => {
    const lead = await sentLead();
    expect(await arrives(bounced, options)).toBe(401);
    expect(await again(lead)).toEqual(lead);
    expect([provider.requests.length, await prisma.notice.count()]).toEqual([0, 0]);
  });

  test("a body that was changed after it was signed changes nothing", async () => {
    const lead = await sentLead();
    const { headers } = signed(event("email.bounced", "x"));
    expect(await arrives(bounced, { headers: Object.fromEntries(headers) })).toBe(401);
    expect(await again(lead)).toEqual(lead);
  });

  test("one right signature among several is enough", async () => {
    const good = signed(bounced).headers.get("svix-signature");
    await sentLead();
    expect(await arrives(bounced, { headers: { "svix-signature": `v1,AAAA v2,xyz ${good}` } })).toBe(200);
    expect(await prisma.lead.count({ where: { replyProblem: "BOUNCED" } })).toBe(1);
  });

  test.each(["", "whsec_", "whsec_c2hvcnQ=", undefined])("with the secret %j everything is refused", async (secret) => {
    const lead = await sentLead();
    vi.stubEnv("RESEND_WEBHOOK_SECRET", secret as string);
    expect(await arrives(bounced, { secret: secret || "whsec_" })).toBe(503);
    expect(await again(lead)).toEqual(lead);
  });

  test("on any other host there is no such address", async () => {
    await sentLead();
    expect(await arrives(bounced, { headers: { "x-platform-path": null } })).toBe(404);
    expect(await prisma.lead.count({ where: { replyProblem: null } })).toBe(1);
  });
});

describe("events", () => {
  test.each(["email.bounced", "email.failed", "email.suppressed", "email.complained"])("%s of a reply is noted, and the dealer is told at once", async (type) => {
    const lead = await sentLead();
    expect(await arrives(event(type, "r-1"))).toBe(200);
    const row = await again(lead);
    expect(row).toMatchObject({ replyProblem: type.slice(6).toUpperCase(), replyStatus: "SENT", replySentAt: lead.replySentAt, adfProblem: null, alertProblem: null });
    expect(Date.now() - row.failedAt!.getTime()).toBeLessThan(5_000);
    expect(provider.delivered).toHaveLength(1);
    expect(provider.delivered[0]).toMatchObject({ to: ["sales@dealer.example.com"], from: "A&A MOTOR PDX <sales@platform.example.com>" });
    expect(provider.delivered[0].replyTo).toBeUndefined();
    expect(provider.delivered[0].text).toContain(`https://app.platform.example.com/portal/leads/${lead.id}`);
  });

  test.each(["email.delivery_delayed", "email.delivered", "email.sent", "email.opened", "email.received", "email.new_kind"])("%s changes nothing", async (type) => {
    const lead = await sentLead();
    expect(await arrives(event(type, "r-1", `lead-${lead.id}-reply`))).toBe(200);
    expect(await again(lead)).toEqual(lead);
    expect(provider.requests).toEqual([]);
  });

  test("an event that matches nothing, or has no shape we know, is answered with success and ignored", async () => {
    const lead = await sentLead();
    const output = await consoleOf(async () => {
      for (const tag of [undefined, "lead-nobody-reply", "lead--reply", `lead-${lead.id}-other`, `lead-${lead.id}`, "x-nobody-notice", "%00"]) {
        expect(await arrives(event("email.bounced", "unknown", tag))).toBe(200);
      }
      for (const body of [null, [], "x", {}, { type: "email.bounced" }, { type: "email.bounced", data: { email_id: 5, tags: { email: ["x"] } } }]) {
        expect(await arrives(body)).toBe(200);
      }
      expect(await arrives(null, { raw: "not json" })).toBe(200);
    });
    expect(output).toBe("");
    expect(await again(lead)).toEqual(lead);
  });

  test("the same event twice, also at the same time, has one effect and sends one email", async () => {
    const lead = await sentLead();
    const bounced = event("email.bounced", "r-1");
    await Promise.all([POST(signed(bounced)), POST(signed(bounced))]);
    await runAfter();
    const first = await again(lead);
    await arrives(bounced, { id: "msg_2" });
    await arrives(event("email.suppressed", "r-1"));
    expect(await again(lead)).toEqual(first);
    expect(provider.requests).toHaveLength(1);
    expect(await prisma.notice.count()).toBe(1);
  });

  test.each([["email.bounced", "email.complained"], ["email.complained", "email.bounced"]])("%s before %s: not arriving is worse than spam, in any order", async (...types) => {
    const lead = await sentLead();
    for (const type of types) await arrives(event(type, "r-1"));
    expect((await again(lead)).replyProblem).toBe("BOUNCED");
    expect(provider.requests).toHaveLength(1);
  });

  test("news of a delivery after a bounce doesn't take the bounce back", async () => {
    const lead = await sentLead();
    await arrives(event("email.bounced", "r-1"));
    await arrives(event("email.delivered", "r-1"));
    expect((await again(lead)).replyProblem).toBe("BOUNCED");
  });

  test("a bounce that comes before we noted the email's id finds its lead by the tag", async () => {
    const lead = await sentLead({ replyEmailId: null, replyStatus: "PENDING", replySentAt: null });
    await arrives(event("email.bounced", "r-9", `lead-${lead.id}-reply`));
    expect((await again(lead)).replyProblem).toBe("BOUNCED");
    expect(provider.requests).toHaveLength(1);
  });

  test("a tag doesn't count for an email that has another id", async () => {
    const lead = await sentLead();
    await arrives(event("email.bounced", "r-9", `lead-${lead.id}-reply`));
    expect(await again(lead)).toEqual(lead);
  });

  test("the pipeline notes the id of each email, and a bounce meanwhile isn't lost", async () => {
    const { id } = await makeLead({ replyStatus: "PENDING", replySentAt: null, adfStatus: "PENDING", dealerAlertStatus: "PENDING", attempts: 0, nextAttemptAt: new Date(), createdAt: new Date() });
    provider.after = async (message) => {
      // Faster than the answer to our own request.
      if (message.idempotencyKey.endsWith("/reply")) await POST(signed(event("email.bounced", `id-${message.idempotencyKey}`, `lead-${id}-reply`)));
    };
    await processLead(id);
    expect(await prisma.lead.findUniqueOrThrow({ where: { id } })).toMatchObject({
      replyStatus: "SENT", replyProblem: "BOUNCED", replyEmailId: `id-lead/${id}/reply`, adfEmailId: `id-lead/${id}/adf`, alertEmailId: `id-lead/${id}/alert`,
    });
  });

  test("a database that is gone is an error, so the provider sends the event again", async () => {
    await sentLead();
    vi.spyOn(prisma.lead, "findFirst").mockRejectedValueOnce(Object.assign(new Error("leaky@example.com"), { code: "P1001" }));
    const output = await consoleOf(async () => expect(await arrives(event("email.bounced", "r-1"))).toBe(500));
    expect(output).toContain("P1001");
    expect(output).not.toMatch(/leaky/i);
    expect(await arrives(event("email.bounced", "r-1"))).toBe(200);
    expect(provider.requests).toHaveLength(1);
  });
});

describe("what the dealer reads", () => {
  const noticeOn = async (type: string, emailId: string, extra: Parameters<typeof makeLead>[0] = {}) => {
    const lead = await sentLead(extra);
    await arrives(event(type, emailId));
    return { lead, ...provider.delivered[0] };
  };

  test("a reply that came back: call them, if there is a number", async () => {
    const { subject, text } = await noticeOn("email.bounced", "r-1");
    expect(subject).toBe("Our reply didn't reach a shopper");
    expect(text).toMatch(/Dec 15, 2:41 PM/);
    expect(text).toMatch(/email address doesn't work/);
    expect(text).toMatch(/call them instead/i);
  });

  test("without a number nobody is told to call", async () => {
    const { text } = await noticeOn("email.suppressed", "r-1", { phone: null });
    expect(text).not.toMatch(/call/i);
    expect(text).toMatch(/no phone number/);
  });

  test("a reply that the provider couldn't send isn't blamed on the address", async () => {
    const { text } = await noticeOn("email.failed", "r-1");
    expect(text).not.toMatch(/doesn't work/);
    expect(text).toMatch(/email or call/i);
  });

  test("a reply marked as spam: no more emails to them", async () => {
    const { subject, text } = await noticeOn("email.complained", "r-1");
    expect(subject).toBe("A shopper marked our reply as spam");
    expect(text).toMatch(/don't email them again/i);
  });

  test("a lead that isn't in DealerCenter is to be entered by hand", async () => {
    const { lead, subject, text, to } = await noticeOn("email.bounced", "d-1");
    expect(to).toEqual(["sales@dealer.example.com"]);
    expect(subject).toBe("A lead didn't reach DealerCenter");
    expect(text).toMatch(/enter it in DealerCenter yourself/);
    expect(await again(lead)).toMatchObject({ adfProblem: "BOUNCED", replyProblem: null });
  });

  test("a bounced alert doesn't go to the address that just bounced", async () => {
    const lead = await sentLead();
    await arrives(event("email.bounced", "a-1"));
    expect(await again(lead)).toMatchObject({ alertProblem: "BOUNCED", failedAt: expect.any(Date) });
    expect(provider.requests).toEqual([]);
  });

  test("nothing that the shopper typed or the event held is in an email, a notice or the log", async () => {
    const output = await consoleOf(async () => {
      await sentLead();
      for (const id of ["r-1", "d-1", "a-1"]) await arrives(event("email.bounced", id));
    });
    expect(provider.delivered).toHaveLength(2);
    expect(JSON.stringify(provider.delivered) + JSON.stringify(await prisma.notice.findMany()) + output).not.toMatch(/leaky|shopper@|555-0147/i);
  });
});

describe("no loops", () => {
  test("a notice that bounces, is marked as spam or fails causes no other notice", async () => {
    await sentLead();
    await arrives(event("email.bounced", "r-1"));
    const notice = await prisma.notice.findFirstOrThrow();
    expect(notice.emailId).toBe(`id-${provider.delivered[0].idempotencyKey}`);
    const output = await consoleOf(async () => {
      for (const type of ["email.bounced", "email.complained", "email.failed", "email.suppressed"]) expect(await arrives(event(type, notice.emailId!))).toBe(200);
      // Before its id was noted.
      expect(await arrives(event("email.bounced", "early", provider.delivered[0].idempotencyKey.replaceAll("/", "-")))).toBe(200);
    });
    expect(output).toContain(notice.id);
    expect(output).not.toMatch(/leaky/i);
    expect(await prisma.notice.count()).toBe(1);
    expect(provider.requests).toHaveLength(1);
  });
});

test("a notice that can't be sent right away is sent by the retry job, with the same key and text", async () => {
  await sentLead();
  provider.after = () => {
    throw new EmailFailure("timeout", { mayHaveGone: true });
  };
  await consoleOf(() => arrives(event("email.bounced", "r-1")));
  provider.after = () => {};
  expect(await sendDueNotices()).toBe(0); // not yet
  await prisma.notice.updateMany({ data: { nextAttemptAt: new Date(0) } });
  expect(await sendDueNotices()).toBe(1);
  expect(provider.requests[1]).toEqual(provider.requests[0]);
  expect(provider.delivered).toHaveLength(1);
});
