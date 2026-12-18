import { inspect } from "node:util";
import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { prisma } from "@/db/client";
import type { Lead } from "@/generated/prisma/client";
import { EmailFailure, setEmailTransport } from "@/leads/email";
import { isSigned, webhookKey } from "@/leads/webhook";
import { stepStates } from "@/portal/status";
import { resetDb } from "./helpers/db";
import { FakeProvider } from "./helpers/email";
import { makeLead } from "./helpers/leads";
import { consoleOf, fakeRequest } from "./helpers/request";
import { event, signed, WEBHOOK_SECRET } from "./helpers/webhook";

// What becomes of an email after the provider took it.

const after = vi.hoisted(() => vi.fn<(task: () => Promise<unknown>) => void>());
vi.mock("next/server", async (original) => ({ ...(await original<object>()), after }));
vi.mock("@/dealers/aamotorpdx", async (original) => {
  const { aamotorpdx } = await original<typeof import("@/dealers/aamotorpdx")>();
  const dealercenter = { ...aamotorpdx.dealercenter, leadEmail: "adf@dealercenter.example.com" };
  return { aamotorpdx: { ...aamotorpdx, dealercenter } };
});
vi.mock("next/headers", async () => (await import("./helpers/request")).nextHeaders());
vi.mock("@/auth/session", async (original) => ({
  ...(await original<typeof import("@/auth/session")>()),
  requireUser: async () => ({ id: "u", email: "sam@example.com", role: "OWNER", dealerSlug: null }),
}));
const { default: AdminPage } = await import("@/app/(platform)/admin/page");
const { POST } = await import("@/app/api/webhooks/resend/route");
const { processLead } = await import("@/leads/process");
const { queueHeldNotices } = await import("@/leads/held-notice");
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
    createdAt: new Date("2026-12-15T22:41:00Z"), adfEmailId: "d-1", ...extra,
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
  vi.stubEnv("OWNER_ALERT_EMAIL", "sam@owner.example.com");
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
  const bounced = event("email.bounced", "d-1");
  // Functions, so that the times count from when a case runs and not from when the file was read.
  test.each<[string, () => Parameters<typeof signed>[1]]>([
    ["of another secret", () => ({ secret: other })],
    ["missing", () => ({ headers: { "svix-signature": null } })],
    ["without its id", () => ({ headers: { "svix-id": null } })],
    ["of another id", () => ({ headers: { "svix-id": "msg_2" } })],
    ["without a time", () => ({ headers: { "svix-timestamp": null } })],
    ["with another time", () => ({ headers: { "svix-timestamp": String(Math.floor(Date.now() / 1000) - 60) } })],
    ["with something that is no time", () => ({ headers: { "svix-timestamp": "NaN" } })],
    ["more than 5 minutes old", () => ({ at: Date.now() - 5.1 * MINUTE })],
    ["more than 5 minutes early", () => ({ at: Date.now() + 5.1 * MINUTE })],
    ["empty", () => ({ headers: { "svix-signature": "" } })],
    ["of no length", () => ({ headers: { "svix-signature": "v1," } })],
    ["of another version only", () => ({ headers: { "svix-signature": "v2,AAAA" } })],
  ])("one %s changes nothing", async (_, options) => {
    const lead = await sentLead();
    expect(await arrives(bounced, options())).toBe(401);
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
    expect(await prisma.lead.count({ where: { adfProblem: "BOUNCED" } })).toBe(1);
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
    expect(await prisma.lead.count({ where: { adfProblem: null } })).toBe(1);
  });
});

describe("before the body is read", () => {
  const request = (headers: Record<string, string | null>, body: BodyInit) => {
    const good = signed(event("email.bounced", "d-1"));
    const all = new Headers(good.headers);
    for (const [name, value] of Object.entries(headers)) {
      if (value === null) all.delete(name);
      else all.set(name, value);
    }
    return new NextRequest(good.url, { method: "POST", headers: all, body, duplex: "half" } as never);
  };
  test.each<[string, Record<string, string | null>]>([
    ["no signature", { "svix-signature": null }],
    ["an old time", { "svix-timestamp": "1731705121" }],
  ])("%s is enough to refuse it", async (_, headers) => {
    const sent = request(headers, "x".repeat(1000));
    expect((await POST(sent)).status).toBe(401);
    expect(sent.bodyUsed).toBe(false);
  });
  test("a body that is announced as huge, or turns out to be, is refused without reading it all", async () => {
    expect((await POST(request({ "content-length": "90000000" }, "x"))).status).toBe(413);
    let chunks = 0;
    const endless = new ReadableStream({ pull: (stream) => void (chunks++ < 5_000 ? stream.enqueue(new Uint8Array(64 * 1024)) : stream.close()) });
    expect((await POST(request({}, endless))).status).toBe(413);
    expect(chunks).toBeLessThan(20);
  });
});

describe("refused reports on the owner's page", () => {
  const other = `whsec_${Buffer.alloc(24, "other").toString("base64")}`;
  const page = async () => inspect(await AdminPage(), { depth: null }).replace(/\s+/g, " ");
  beforeEach(async () => {
    fakeRequest.reset();
    vi.stubEnv("NODE_ENV", "production");
    // Another minute than the test before, as the log and the database hear of them once a minute.
    vi.useFakeTimers({ toFake: ["Date"], now: Date.now() + (minutes += 10) * 60_000 });
  });
  afterEach(() => vi.useRealTimers());
  let minutes = 0;

  test("with a wrong signature they are noted once a minute, as a short code, and cause no email", async () => {
    await sentLead();
    const lastTime = vi.spyOn(prisma.lastTime, "upsert");
    const output = await consoleOf(async () => {
      for (let i = 0; i < 5; i++) expect(await arrives(event("email.bounced", "d-1"), { secret: other })).toBe(401);
    });
    expect(output.match(/bad_signature/g)).toHaveLength(1);
    expect(output).not.toMatch(/leaky/i);
    expect(lastTime).toHaveBeenCalledTimes(1);
    expect(provider.requests).toEqual([]);
    expect(await page()).toMatch(/signing secret/);
    vi.setSystemTime(Date.now() + 24.1 * 60 * 60_000);
    expect(await page()).not.toMatch(/signing secret/);
  });
  test("a real one after the last refused one proves the secret, one before it doesn't", async () => {
    const refused = () => consoleOf(() => arrives(event("email.bounced", "d-1"), { secret: other }));
    const real = () => arrives(event("email.delivered", "d-1"));
    const later = (ms: number) => vi.setSystemTime(Date.now() + ms);
    await refused();
    expect(await page()).toMatch(/No real report has come in so far\. That is normal when no email came back/);
    later(1000);
    await real();
    expect(await page()).toMatch(/nothing to do/i);
    later(61_000);
    await refused();
    expect(await page()).not.toMatch(/nothing to do/i);
    expect(await page()).toMatch(/The last real report came today/);
    expect(await page()).toMatch(/signing secret/);
    // Also within the minute in which the same isn't written down again.
    later(1000);
    await real();
    expect(await page()).toMatch(/nothing to do/i);
    later(23 * 60 * 60_000);
    await refused();
    later(2 * 60 * 60_000);
    expect(await page()).toMatch(/The last real report came/);
  });
  test("a request that isn't a report at all isn't worth a word", async () => {
    await arrives(event("email.bounced", "d-1"), { headers: { "svix-signature": null } });
    await arrives(event("email.bounced", "d-1"), { at: Date.now() - 10 * 60_000 });
    expect(await page()).not.toMatch(/signature/);
  });
});

describe("events", () => {
  test.each(["email.bounced", "email.failed", "email.suppressed", "email.complained"])("%s is noted, and no email follows from it at once", async (type) => {
    const lead = await sentLead();
    expect(await arrives(event(type, "d-1"))).toBe(200);
    const row = await again(lead);
    expect(row).toEqual({ ...lead, adfProblem: type.slice(6).toUpperCase(), adfFailedAt: expect.any(Date) });
    expect(Date.now() - row.adfFailedAt!.getTime()).toBeLessThan(5_000);
    // The watch tells the owner, however many leads it is about (owner-alert.test.ts).
    expect(provider.requests).toEqual([]);
    expect(await prisma.notice.count()).toBe(0);
  });

  test.each(["email.delivery_delayed", "email.delivered", "email.sent", "email.opened", "email.received", "email.new_kind"])("%s changes nothing", async (type) => {
    const lead = await sentLead();
    expect(await arrives(event(type, "d-1", `lead-${lead.id}-adf`))).toBe(200);
    expect(await again(lead)).toEqual(lead);
    expect(provider.requests).toEqual([]);
  });

  test("an event that matches nothing, or has no shape we know, is answered with success and ignored", async () => {
    const lead = await sentLead();
    const output = await consoleOf(async () => {
      for (const tag of [undefined, "lead-nobody-adf", "lead--adf", `lead-${lead.id}-reply`, `lead-${lead.id}-other`, `lead-${lead.id}`, "x-nobody-notice", "%00"]) {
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

  test("the same event twice, also at the same time, has one effect", async () => {
    const lead = await sentLead();
    const bounced = event("email.bounced", "d-1");
    await Promise.all([POST(signed(bounced)), POST(signed(bounced))]);
    await runAfter();
    const first = await again(lead);
    await arrives(bounced, { id: "msg_2" });
    await arrives(event("email.suppressed", "d-1"));
    expect(first.adfProblem).toBe("BOUNCED");
    expect(await again(lead)).toEqual(first);
  });

  test.each([["email.bounced", "email.complained"], ["email.complained", "email.bounced"]])("%s before %s: not arriving is worse than spam, in any order", async (...types) => {
    const lead = await sentLead();
    for (const type of types) await arrives(event(type, "d-1"));
    expect((await again(lead)).adfProblem).toBe("BOUNCED");
  });

  test("news of a delivery after a bounce doesn't take the bounce back", async () => {
    const lead = await sentLead();
    await arrives(event("email.bounced", "d-1"));
    await arrives(event("email.delivered", "d-1"));
    expect((await again(lead)).adfProblem).toBe("BOUNCED");
  });

  test("a bounce that comes before we noted the email's id finds its lead by the tag", async () => {
    const lead = await sentLead({ adfEmailId: null, adfStatus: "PENDING" });
    await arrives(event("email.bounced", "d-9", `lead-${lead.id}-adf`));
    expect((await again(lead)).adfProblem).toBe("BOUNCED");
  });

  test("a tag doesn't count for an email that has another id", async () => {
    const lead = await sentLead();
    await arrives(event("email.bounced", "d-9", `lead-${lead.id}-adf`));
    expect(await again(lead)).toEqual(lead);
  });

  test("the pipeline notes the email's id, and a bounce meanwhile isn't lost", async () => {
    const { id } = await makeLead({ adfStatus: "PENDING", attempts: 0, nextAttemptAt: new Date(), createdAt: new Date() });
    // Faster than the answer to our own request.
    provider.after = (message) => POST(signed(event("email.bounced", `id-${message.idempotencyKey}`, `lead-${id}-adf`)));
    await processLead(id);
    expect(await prisma.lead.findUniqueOrThrow({ where: { id } })).toMatchObject({ adfStatus: "SENT", adfProblem: "BOUNCED", adfEmailId: `id-lead/${id}/adf` });
  });

  test("a database that is gone is an error, so the provider sends the event again", async () => {
    await sentLead();
    vi.spyOn(prisma.lead, "findFirst").mockRejectedValueOnce(Object.assign(new Error("leaky@example.com"), { code: "P1001" }));
    const output = await consoleOf(async () => expect(await arrives(event("email.bounced", "d-1"))).toBe(500));
    expect(output).toContain("P1001");
    expect(output).not.toMatch(/leaky/i);
    expect(await arrives(event("email.bounced", "d-1"))).toBe(200);
    expect(await prisma.lead.count({ where: { adfProblem: "BOUNCED" } })).toBe(1);
  });
});

describe("what the portal says", () => {
  test("a lead that isn't in DealerCenter is to be entered by hand", async () => {
    const lead = await sentLead();
    await arrives(event("email.bounced", "d-1"));
    expect(stepStates(await again(lead))).toEqual([{ name: "Lead to DealerCenter", tone: "failed", label: "Didn't arrive", detail: expect.stringContaining("enter it there yourself") }]);
  });

  test.each(["Transient", "Undetermined", undefined])("a bounce of type %s may be only for now, and one for good replaces it", async (type) => {
    const bounced = event("email.bounced", "d-1");
    bounced.data.bounce = type ? { type, subType: "MailboxFull", message: "Leaky message" } : undefined;
    const lead = await sentLead();
    await arrives(bounced);
    expect((await again(lead)).adfProblem).toBe("BOUNCED_OTHER");
    await arrives(event("email.bounced", "d-1"));
    expect((await again(lead)).adfProblem).toBe("BOUNCED");
  });

  test("nothing that the shopper typed or the event held is in the log", async () => {
    const output = await consoleOf(async () => {
      await sentLead();
      await arrives(event("email.bounced", "d-1"));
    });
    expect(output).not.toMatch(/leaky|shopper@|555-0147/i);
  });
});

/** The email to the owner about held leads. */
async function heldNotice() {
  await sentLead({ heldReason: "TOO_FAST" });
  await queueHeldNotices();
  await sendDueNotices();
  return prisma.notice.findFirstOrThrow();
}

describe("no loops", () => {
  test("a notice that bounces, is marked as spam or fails causes no other notice", async () => {
    const notice = await heldNotice();
    expect(notice.emailId).toBe(`id-${provider.delivered[0].idempotencyKey}`);
    const output = await consoleOf(async () => {
      for (const type of ["email.bounced", "email.complained", "email.failed", "email.suppressed"]) expect(await arrives(event(type, notice.emailId!))).toBe(200);
      // Before its id was noted.
      expect(await arrives(event("email.bounced", "early", provider.delivered[0].idempotencyKey.replaceAll("/", "-")))).toBe(200);
    });
    expect(output).toContain(notice.id);
    expect(output).not.toMatch(/leaky/i);
    expect(await prisma.notice.findMany()).toMatchObject([{ problem: "BOUNCED" }]);
    expect(provider.requests).toHaveLength(1);
  });
});

test("a notice that can't be sent right away is sent by the retry job, with the same key and text", async () => {
  provider.after = () => {
    throw new EmailFailure("timeout", { mayHaveGone: true });
  };
  await consoleOf(() => heldNotice());
  provider.after = () => {};
  expect(await sendDueNotices()).toBe(0); // not yet
  await prisma.notice.updateMany({ data: { nextAttemptAt: new Date(0) } });
  expect(await sendDueNotices()).toBe(1);
  expect(provider.requests[1]).toEqual(provider.requests[0]);
  expect(provider.delivered).toHaveLength(1);
});
