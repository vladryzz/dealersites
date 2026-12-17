import { randomUUID } from "node:crypto";
import { inspect } from "node:util";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { prisma } from "@/db/client";
import type { HoldReason, Prisma } from "@/generated/prisma/client";
import { formToken } from "@/leads/bot-check";
import { aamotorpdx } from "@/dealers/aamotorpdx";
import { EmailFailure, setEmailTransport } from "@/leads/email";
import { LEAD_LIMITS } from "@/leads/limits";
import { application, leaks, scans, TEST_KEY } from "./helpers/credit";
import { resetDb } from "./helpers/db";
import { FakeProvider } from "./helpers/email";
import { consoleOf, fakeRequest } from "./helpers/request";

// From the form to the last retry: what is held, what is refused, and that nothing is sent for a held lead.

const { after, bucket } = vi.hoisted(() => ({
  after: vi.fn<(task: () => Promise<unknown>) => void>(),
  bucket: { objects: new Map<string, string>(), put: vi.fn() },
}));
vi.mock("next/server", async (original) => ({ ...(await original<object>()), after }));
vi.mock("next/headers", async () => (await import("./helpers/request")).nextHeaders());
vi.mock("@/storage/bucket", () => ({
  putObjectText: async (key: string, text: string) => {
    await bucket.put(key);
    bucket.objects.set(key, text);
  },
  getObjectText: async (key: string) => bucket.objects.get(key)!,
  deleteObject: async (key: string) => void bucket.objects.delete(key),
}));
vi.mock("@/dealers/aamotorpdx", async (original) => {
  const { aamotorpdx } = await original<typeof import("@/dealers/aamotorpdx")>();
  const dealercenter = { ...aamotorpdx.dealercenter, leadEmail: "adf@dealercenter.example.com" };
  return { aamotorpdx: { ...aamotorpdx, dealercenter, notifyEmails: ["sales@dealer.example.com"] } };
});

const { submitLead, submitLeadForm } = await import("@/leads/submit");
const { submitCreditApp } = await import("@/credit/submit");
const { openDetails } = await import("@/credit/open");
const { purgeCreditApps } = await import("@/credit/purge");
const { processLead } = await import("@/leads/process");
const { retryDueLeads } = await import("@/leads/retry");
const { queueHeldNotices } = await import("@/leads/held-notice");
const { sendDueNotices } = await import("@/leads/notice");
const { MOST_UNCOUNTED, noteRefusal } = await import("@/leads/refusals");
const { saveOnce } = await import("@/leads/save");
const { START } = await import("@/leads/form");
type SentForm = import("@/leads/save").SentForm;
type LeadInput = import("@/leads/schema").LeadInput;

const DEALER = "aamotorpdx";
const PHONE = "(503) 386-2867";
const SECOND = 1000;
const MINUTE = 60 * SECOND;
const HOUR = 60 * MINUTE;
const ago = (ms: number) => new Date(Date.now() - ms);
/** The part of the retry job that tells dealers about held leads. */
const sendHeldNotices = async () => (await queueHeldNotices(), await sendDueNotices());
const tokenFrom = (msAgo: number, dealer = DEALER) => formToken(dealer, Date.now() - msAgo);

const lead = (extra: Record<string, unknown> = {}): LeadInput => ({
  type: "CONTACT", idempotencyKey: randomUUID(), firstName: "Testy", lastName: "McSample", email: "testy@example.com",
  smsConsent: false, website: "", formToken: tokenFrom(10 * SECOND), ...extra,
}) as LeadInput;
const finance = (extra: Record<string, unknown> = {}) =>
  application({ website: "", formToken: tokenFrom(5 * MINUTE), ...extra });

/** Leads that are there already, each from an address and a visitor of its own unless told otherwise. */
const there = (count: number, extra: Partial<Prisma.LeadCreateManyInput> = {}) =>
  prisma.lead.createMany({
    data: Array.from({ length: count }, () => ({
      dealerSlug: DEALER, type: "CONTACT" as const, idempotencyKey: randomUUID(), firstName: "Testy", lastName: "McSample",
      email: `${randomUUID()}@example.com`, nextAttemptAt: null, replyStatus: "SENT" as const, adfStatus: "SENT" as const, dealerAlertStatus: "SENT" as const,
      ...extra,
    })),
  });

type Outcome = HoldReason | "sent" | "refused";
async function outcomeOf(input: LeadInput): Promise<Outcome> {
  const result = await submitLead(input);
  if (!result.ok) {
    expect(result.errors).toEqual({ form: expect.stringContaining(`call us at ${PHONE}`) });
    return "refused";
  }
  return (await prisma.lead.findUniqueOrThrow({ where: { id: result.leadId } })).heldReason ?? "sent";
}
const from = (address: string) => fakeRequest.open("/", { "x-dealer-slug": DEALER, "x-forwarded-for": address });
/** What was to run after the responses so far. */
const runAfter = async () => {
  for (const [task] of after.mock.calls.splice(0)) await task();
};

let provider: FakeProvider;
beforeEach(async () => {
  await resetDb();
  after.mockReset();
  bucket.objects.clear();
  bucket.put.mockReset();
  provider = new FakeProvider();
  setEmailTransport(provider.send);
  from("203.0.113.10");
  vi.stubEnv("PLATFORM_SENDING_DOMAIN", "platform.example.com");
  vi.stubEnv("PII_ENCRYPTION_KEY", TEST_KEY);
  vi.stubEnv("ID_SCAN_STORAGE", "");
  vi.stubEnv("AI_REPLIES", "off");
});
afterEach(() => {
  vi.useRealTimers();
  setEmailTransport(null);
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe("the numbers", () => {
  test("are the ones that were agreed", () => {
    const { email, visitor, dealerHour, dealerDay } = LEAD_LIMITS;
    expect([email, visitor, dealerHour, dealerDay]).toEqual([
      { withinMs: HOUR, heldFrom: 6, refusedFrom: 21 },
      { withinMs: HOUR, heldFrom: 11, refusedFrom: 31 },
      { withinMs: HOUR, heldFrom: 41, refusedFrom: 501 },
      { withinMs: 24 * HOUR, heldFrom: 201, refusedFrom: 1001 },
    ]);
  });
});

describe("limits, at their edges", () => {
  /** The visitor key that the address of this test gets. */
  async function ourKey() {
    const result = await submitLead(lead({ email: "first@example.com" }));
    if (!result.ok) throw new Error("refused");
    const { visitorKey } = await prisma.lead.findUniqueOrThrow({ where: { id: result.leadId } });
    await prisma.lead.deleteMany();
    return visitorKey;
  }
  const edges = (limit: { heldFrom: number; refusedFrom: number }, reason: HoldReason): [number, Outcome][] => [
    [limit.heldFrom - 2, "sent"], // the last normal one
    [limit.heldFrom - 1, reason], // the first held one
    [limit.refusedFrom - 2, reason], // the last held one
    [limit.refusedFrom - 1, "refused"],
  ];

  test.each(edges(LEAD_LIMITS.email, "SAME_EMAIL"))("with %i leads of this email address, the next is %s", async (count, expected) => {
    await there(count, { email: "testy@example.com" });
    expect(await outcomeOf(lead())).toBe(expected);
    expect(await prisma.lead.count()).toBe(expected === "refused" ? count : count + 1);
  });

  test.each(edges(LEAD_LIMITS.visitor, "SAME_VISITOR"))("with %i leads of this visitor, the next is %s", async (count, expected) => {
    const visitorKey = await ourKey();
    expect(visitorKey).toMatch(/^[0-9a-f]{64}$/);
    await there(count, { visitorKey });
    expect(await outcomeOf(lead())).toBe(expected);
  });

  test.each(edges(LEAD_LIMITS.dealerHour, "DEALER_HOUR"))("with %i leads of the dealer within an hour, the next is %s", async (count, expected) => {
    await there(count, { createdAt: ago(59 * MINUTE) });
    expect(await outcomeOf(lead())).toBe(expected);
  });

  test.each(edges(LEAD_LIMITS.dealerDay, "DEALER_DAY"))("with %i leads of the dealer within 24 hours, the next is %s", async (count, expected) => {
    await there(count, { createdAt: ago(23.9 * HOUR) });
    expect(await outcomeOf(lead())).toBe(expected);
  });

  test("older leads and other dealers' leads don't count", async () => {
    const visitorKey = await ourKey();
    const ours = { email: "testy@example.com", visitorKey };
    await there(35, { ...ours, createdAt: ago(61 * MINUTE) });
    await there(35, { ...ours, dealerSlug: "other" });
    await there(1100, { createdAt: ago(24.1 * HOUR) });
    expect(await outcomeOf(lead())).toBe("sent");
  });

  test("a +tag or capital letters don't make another address; another mailbox does", async () => {
    const variants = ["testy@example.com", "Testy+a@Example.com", "testy+b+c@example.com", "TESTY+@example.com", "testy+d@example.com"];
    for (const email of variants) expect(await outcomeOf(lead({ email })), email).toBe("sent");
    expect(await outcomeOf(lead({ email: "testy+e@example.com" }))).toBe("SAME_EMAIL");
    expect(await outcomeOf(lead({ email: "testy@other.example.com" }))).toBe("sent");
    // Kept as typed, because that is where a reply has to go.
    expect(await prisma.lead.count({ where: { email: "testy+a@example.com" } })).toBe(1);
  });

  test("one /64 of IPv6 is one visitor, the next one is another", async () => {
    for (let i = 1; i <= 10; i++) {
      from(`2001:db8:1:2::${i}`);
      expect(await outcomeOf(lead({ email: `v${i}@example.com` }))).toBe("sent");
    }
    from("2001:db8:1:2:ffff::1");
    expect(await outcomeOf(lead({ email: "v11@example.com" }))).toBe("SAME_VISITOR");
    from("2001:db8:1:3::1");
    expect(await outcomeOf(lead({ email: "v12@example.com" }))).toBe("sent");
  });

  test.each(["", "not an address"])("without a valid address (%j) the visitor's limit is skipped", async (address) => {
    await consoleOf(async () => {
      from(address);
      for (let i = 0; i < 12; i++) expect(await outcomeOf(lead({ email: `n${i}@example.com` }))).toBe("sent");
    });
    expect(await prisma.lead.count({ where: { visitorKey: { not: null } } })).toBe(0);
  });

  const spam = { heldReason: "HIDDEN_FIELD" as const, replyStatus: "PENDING" as const };

  test("a flood of held leads doesn't hold or refuse a real one: it gets its normal reply", async () => {
    await there(600, { ...spam, createdAt: ago(59 * MINUTE) });
    await there(600, { ...spam, createdAt: ago(20 * HOUR) });
    expect(await outcomeOf(lead())).toBe("sent");
    await runAfter();
    expect(provider.steps).toEqual(["reply", "adf", "alert"]);
  });

  test("the 41st real lead within an hour is held, whatever spam came with it", async () => {
    await there(100, spam);
    await there(39);
    expect(await outcomeOf(lead())).toBe("sent");
    expect(await outcomeOf(lead({ email: "next@example.com" }))).toBe("DEALER_HOUR");
  });

  test("the 201st real lead within 24 hours is held, whatever spam came with it", async () => {
    await there(300, { ...spam, createdAt: ago(5 * HOUR) });
    await there(199, { createdAt: ago(5 * HOUR) });
    expect(await outcomeOf(lead())).toBe("sent");
    expect(await outcomeOf(lead({ email: "next@example.com" }))).toBe("DEALER_DAY");
  });

  test.each<[string, number, Partial<Prisma.LeadCreateManyInput>, Outcome]>([
    ["the 500th within an hour", 499, {}, "HIDDEN_FIELD"],
    ["the 501st within an hour", 500, {}, "refused"],
    ["the 1000th within 24 hours", 999, { createdAt: ago(5 * HOUR) }, "HIDDEN_FIELD"],
    ["the 1001st within 24 hours", 1000, { createdAt: ago(5 * HOUR) }, "refused"],
  ])("a suspicious form is refused from the 501st or 1001st lead, held ones included: %s", async (_, count, extra, expected) => {
    await there(count, { ...spam, ...extra });
    expect(await outcomeOf(lead({ website: "x" }))).toBe(expected);
  });

  test("during a flood a form that another limit would hold is refused too", async () => {
    await there(500, spam);
    await there(5, { email: "testy@example.com" });
    expect(await outcomeOf(lead())).toBe("refused");
    expect(await outcomeOf(lead({ email: "real@example.com" }))).toBe("sent");
  });

  test("a refused lead doesn't count, so the wait never gets longer; a held one does", async () => {
    await there(19, { email: "testy@example.com" });
    const outcomes: Outcome[] = [];
    for (let i = 0; i < 4; i++) outcomes.push(await outcomeOf(lead()));
    expect(outcomes).toEqual(["SAME_EMAIL", "refused", "refused", "refused"]);
    expect(await prisma.lead.count()).toBe(20);
  });

  test.each([
    ["the first held one of an address", 4, { email: "testy@example.com" }, {}, { sent: 1, held: 5, refused: 0 }],
    ["the first refused one of an address", 18, { email: "testy@example.com" }, {}, { sent: 0, held: 2, refused: 4 }],
    ["the dealer's first held one, all from other addresses", 39, {}, { email: undefined }, { sent: 1, held: 5, refused: 0 }],
  ])("of sends that arrive together each one counts the others, at %s", async (_, count, extra, input, expected) => {
    await there(count, extra);
    const inputs = Array.from({ length: 6 }, (_, i) => lead("email" in input ? { email: `s${i}@example.com` } : {}));
    const results = await Promise.all(inputs.map((one) => submitLead(one)));
    const held = await prisma.lead.count({ where: { heldReason: { not: null } } });
    const refused = results.filter((result) => !result.ok).length;
    expect({ sent: 6 - held - refused, held, refused }).toEqual(expected);
  });

  test("sending the same form again is the same lead and counts once, held or not", async () => {
    await there(4, { email: "testy@example.com" });
    const fifth = lead();
    const first = await submitLead(fifth);
    for (let i = 0; i < 3; i++) expect(await submitLead({ ...fifth, formToken: tokenFrom(1) })).toEqual(first);
    const sixth = lead();
    const held = await submitLead(sixth);
    expect(held).toMatchObject({ ok: true, held: true });
    for (let i = 0; i < 16; i++) expect(await submitLead(sixth)).toEqual(held);
    expect(await prisma.lead.count()).toBe(6);
    expect(after).toHaveBeenCalledTimes(1);
  });

  test("no address is stored readably", async () => {
    await submitLead(lead());
    await submitLead(lead({ email: "two@example.com" }));
    const rows = await prisma.lead.findMany();
    expect(inspect(rows)).not.toContain("203.0.113.10");
    expect(rows[0].visitorKey).toBe(rows[1].visitorKey);
  });
});

describe("the bot check", () => {
  test.each<[string, Record<string, unknown>, Outcome]>([
    ["the hidden field is filled", { website: "https://spam.example.com" }, "HIDDEN_FIELD"],
    ["the hidden field holds something that isn't text", { website: { a: 1 } }, "HIDDEN_FIELD"],
    ["there is no token", { formToken: undefined }, "NO_TOKEN"],
    ["the token is empty", { formToken: "" }, "NO_TOKEN"],
    ["the token isn't text", { formToken: ["x"] }, "NO_TOKEN"],
    ["the token is made up", { formToken: `${Date.now().toString(36)}.${"A".repeat(43)}` }, "NO_TOKEN"],
    ["the token is for another dealer", { formToken: tokenFrom(MINUTE, "other") }, "NO_TOKEN"],
  ])("held when %s", async (_, extra, expected) => {
    expect(await outcomeOf(lead(extra))).toBe(expected);
  });

  test("a token can't be given another time", async () => {
    const [, signature] = tokenFrom(1).split(".");
    expect(await outcomeOf(lead({ formToken: `${(Date.now() - HOUR).toString(36)}.${signature}` }))).toBe("NO_TOKEN");
  });

  test("a form is held when sent under 2 seconds or over 24 hours after it was opened", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    const now = Date.now();
    const at = (age: number, i: number) => outcomeOf(lead({ email: `t${i}@example.com`, formToken: formToken(DEALER, now - age) }));
    const ages = [0, 1_999, 2_000, 24 * HOUR, 24 * HOUR + 1, -MINUTE];
    const outcomes: Outcome[] = [];
    for (const [i, age] of ages.entries()) outcomes.push(await at(age, i));
    expect(outcomes).toEqual(["TOO_FAST", "TOO_FAST", "sent", "sent", "TOO_OLD", "TOO_FAST"]);
  });

  test("never refuses: a suspicious form with a mistake is told about the mistake, like any other", async () => {
    expect(await submitLead(lead({ website: "x", email: "" }))).toEqual({ ok: false, errors: { email: "Enter your email" } });
    expect(await prisma.lead.count()).toBe(0);
  });

  test("the limits refuse a suspicious form too", async () => {
    await there(20, { email: "testy@example.com" });
    expect(await outcomeOf(lead({ website: "x" }))).toBe("refused");
  });

  test("without the secret in production leads are sent on, with a code in the log; what needs no secret still holds", async () => {
    vi.stubEnv("NODE_ENV", "production");
    vi.stubEnv("SESSION_SECRET", "");
    const output = await consoleOf(async () => {
      expect(formToken(DEALER)).toBe("");
      expect(await outcomeOf(lead({ formToken: "" }))).toBe("sent");
      expect(await outcomeOf(lead({ formToken: "", website: "x" }))).toBe("HIDDEN_FIELD");
    });
    expect(output).toContain("session_secret");
    expect(output).not.toMatch(/testy|203\.0\.113/i);
    expect(await prisma.lead.count({ where: { visitorKey: { not: null } } })).toBe(0);
  });
});

describe("what the shopper sees", () => {
  function form(fields: Record<string, string>) {
    const data = new FormData();
    const { type, idempotencyKey, firstName, lastName, email, website, formToken: token } = lead();
    for (const [name, value] of Object.entries({ type, idempotencyKey, firstName, lastName, email, website, formToken: token, ...fields })) data.set(name, value!);
    return data;
  }
  test("a held lead is confirmed without an address to which a reply would go", async () => {
    expect(await submitLeadForm(START, form({}))).toEqual({ status: "sent", firstName: "Testy", email: "testy@example.com" });
    const held = form({ website: "x" });
    expect(await submitLeadForm(START, held)).toEqual({ status: "held", firstName: "Testy" });
    expect(await submitLeadForm(START, held)).toEqual({ status: "held", firstName: "Testy" });
  });

  test("a whole dealer's limit isn't blamed on the shopper", async () => {
    await there(500);
    const result = await submitLead(lead());
    expect(result).toEqual({ ok: false, errors: { form: expect.stringMatching(/^We can't take messages online right now\. Please call us at/) } });
  });

  test("a form with mistakes keeps its token, so that a quick correction isn't held; a worthless one is left to the page", async () => {
    const answer = async (formToken: string) =>
      submitLeadForm(START, form({ email: "testy@", formToken }));
    for (const age of [0, 10 * SECOND]) {
      const token = tokenFrom(age);
      expect(await answer(token)).toMatchObject({ status: "invalid", formToken: token });
    }
    for (const token of [tokenFrom(25 * HOUR), tokenFrom(10 * SECOND, "other"), "", "<b>"]) {
      const state = await answer(token);
      expect(state.status).toBe("invalid");
      expect(state).toHaveProperty("formToken", undefined);
    }
  });
});

describe("nothing is sent for a held lead", () => {
  const read = (id: string) => prisma.lead.findUniqueOrThrow({ where: { id } });
  async function hold(input = lead({ website: "x" })) {
    const result = await submitLead(input);
    if (!result.ok) throw new Error("refused");
    return result.leadId;
  }
  const leadEmails = () => provider.requests.filter(({ idempotencyKey }) => idempotencyKey.startsWith("lead/"));

  test("a normal lead gets its reply within 30 seconds, a held one nothing", async () => {
    const normal = await submitLead(lead());
    const heldId = await hold();
    await runAfter();
    await processLead(heldId);
    expect(provider.steps).toEqual(["reply", "adf", "alert"]);
    const sent = await read((normal as { leadId: string }).leadId);
    expect(sent.replySentAt!.getTime() - sent.createdAt.getTime()).toBeLessThan(30_000);
    expect(await read(heldId)).toMatchObject({
      heldReason: "HIDDEN_FIELD", attempts: 0, nextAttemptAt: null, replyText: null, adfText: null, alertText: null,
      replyStatus: "PENDING", adfStatus: "PENDING", dealerAlertStatus: "PENDING",
    });
  });

  test.each([
    ["due again", { attempts: 0 }],
    ["left behind by a crash", { attempts: 3, adfText: "x", replyText: "x", replySubject: "x" }],
    ["left behind by a crash in the last attempt", { attempts: 6 }],
  ])("also not by the retry job, if its row says it is %s", async (_, data) => {
    const claude = vi.fn();
    const id = await hold();
    await prisma.lead.update({ where: { id }, data: { createdAt: ago(10 * MINUTE), nextAttemptAt: new Date(0), ...data } });
    await retryDueLeads();
    await processLead(id, { claude: { beta: { messages: { create: claude } } } as never });
    expect(leadEmails()).toEqual([]);
    expect(claude).not.toHaveBeenCalled();
    expect(await read(id)).toMatchObject({ attempts: data.attempts, replyStatus: "PENDING", adfStatus: "PENDING" });
  });

  test("held leads that look due don't take the places of others", async () => {
    await there(8, { heldReason: "TOO_FAST", replyStatus: "PENDING", createdAt: ago(HOUR), nextAttemptAt: new Date(0) });
    await there(1, { email: "real@example.com", replyStatus: "PENDING", createdAt: ago(5 * MINUTE), nextAttemptAt: ago(MINUTE) });
    await retryDueLeads();
    expect(leadEmails().map(({ to }) => to)).toEqual([["real@example.com"]]);
  });
});

describe("a credit application", () => {
  const stored = () => prisma.lead.findFirstOrThrow({ where: { type: "FINANCE" }, include: { creditApp: true } });
  const viewer = () => prisma.user.create({ data: { email: "pat@example.com", passwordHash: "x", role: "DEALER", dealerSlug: DEALER } });

  test.each<[string, Record<string, unknown>, HoldReason]>([
    ["with the hidden field filled", { website: "x" }, "HIDDEN_FIELD"],
    ["without a token", { formToken: undefined }, "NO_TOKEN"],
  ])("%s is held, stays encrypted and opens in the portal", async (_, extra, reason) => {
    const result = await submitCreditApp(finance({ idScan: scans.jpeg(), ...extra }));
    expect(result).toEqual({ ok: true, leadId: expect.any(String), held: true });
    await runAfter();
    expect(provider.requests).toEqual([]);
    const saved = await stored();
    expect(saved).toMatchObject({ heldReason: reason, nextAttemptAt: null });
    expect(leaks(inspect(saved, { depth: null }))).toEqual([]);
    expect(await prisma.idScanUpload.count()).toBe(0);
    expect(await openDetails(await viewer(), saved.id)).toMatchObject({ state: "open", details: { ssn: "219-09-9999" } });
    expect(bucket.objects.has(saved.creditApp!.idScanKey!)).toBe(true);
  });

  test("a normal one is sent on", async () => {
    expect(await submitCreditApp(finance())).toEqual({ ok: true, leadId: expect.any(String), held: false });
    await runAfter();
    expect(provider.steps).toEqual(["reply", "adf", "alert"]);
  });

  test("the limits are shared with the other forms: held, then refused without a trace of the scan", async () => {
    await there(19, { email: "testy@example.com" });
    expect(await submitCreditApp(finance({ idScan: scans.png() }))).toMatchObject({ ok: true, held: true });
    bucket.put.mockReset();
    const refused = await submitCreditApp(finance({ idScan: scans.jpeg() }));
    expect(refused).toEqual({ ok: false, errors: { form: expect.stringContaining(PHONE) } });
    expect(bucket.put).not.toHaveBeenCalled();
    expect([await prisma.lead.count(), bucket.objects.size, await prisma.idScanUpload.count()]).toEqual([20, 1, 0]);
  });

  test("refused only when it is saved, because others came in during the upload: the scan goes again", async () => {
    await there(19, { email: "testy@example.com" });
    bucket.put.mockImplementationOnce(() => there(1, { email: "testy@example.com" }));
    expect((await submitCreditApp(finance({ idScan: scans.jpeg() }))).ok).toBe(false);
    expect(bucket.put).toHaveBeenCalledTimes(1);
    expect([bucket.objects.size, await prisma.idScanUpload.count(), await prisma.creditApp.count()]).toEqual([0, 0, 0]);
  });
});

describe("a flood", () => {
  const OTHER = { ...aamotorpdx, slug: "other" };
  const otherForm = (): SentForm => ({ dealer: OTHER, sentAt: new Date(), formKey: randomUUID(), contentHash: "h", email: "b@example.com", suspicion: null, visitorKey: null });
  const contact = async () => ({ type: "CONTACT" as const, firstName: "Testy", lastName: "McSample" });
  const spam = (extra = {}) => lead({ website: "x", email: `${randomUUID()}@example.com`, ...extra });

  const UNCONFIRMED = `We couldn't confirm that we got this. Please send it again in a minute, or call us at ${PHONE}.`;

  /** Earlier tests had refusals too. Counts them, and goes to a time when the log says the same thing again. */
  async function startCounting(later: number) {
    await consoleOf(async () => noteRefusal(DEALER, "BUSY"));
    await runAfter();
    await prisma.refusedForms.deleteMany();
    vi.useFakeTimers({ toFake: ["Date"], now: Date.now() + later });
  }

  test("a refused form opens no transaction, and a refused application doesn't either", async () => {
    await there(500, { heldReason: "TOO_FAST" });
    const transactions = vi.spyOn(prisma, "$transaction");
    expect(await outcomeOf(spam())).toBe("refused");
    expect((await submitCreditApp(finance({ website: "x" }))).ok).toBe(false);
    expect(transactions).not.toHaveBeenCalled();
  });

  test("sending a saved form again is still confirmed while others are refused", async () => {
    const input = spam();
    const first = await submitLead(input);
    expect(first).toMatchObject({ ok: true, held: true });
    await there(500, { heldReason: "TOO_FAST" });
    expect(await submitLead(input)).toEqual(first);
    expect(await outcomeOf({ ...input, firstName: "Other" } as LeadInput)).toBe("refused");
  });

  test("while 800 forms of one dealer are refused, another dealer's lead is saved promptly", async () => {
    await there(1000, { heldReason: "TOO_FAST" });
    const flood = Array.from({ length: 800 }, () => submitLead(spam()));
    await new Promise((resolve) => setTimeout(resolve, 50)); // the flood is first
    const start = Date.now();
    const { result } = await saveOnce(otherForm(), contact);
    const took = Date.now() - start;
    expect(result).toMatchObject({ ok: true, lead: { heldReason: null } });
    expect(took).toBeLessThan(2 * SECOND);
    // And a real one of the dealer under attack goes before the spam.
    expect(await outcomeOf(lead({ email: "real@example.com" }))).toBe("sent");
    expect(Date.now() - start).toBeLessThan(3 * SECOND);
    const answers = await Promise.all(flood);
    expect(answers.filter((answer) => answer.ok)).toEqual([]);
    expect(await prisma.lead.count({ where: { dealerSlug: DEALER } })).toBe(1001);
  }, 30_000);

  test("while 300 forms of one dealer are being saved, another dealer's lead doesn't wait for them all", async () => {
    let open = 0;
    let most = 0;
    const slow = async () => {
      most = Math.max(most, ++open);
      await new Promise((resolve) => setTimeout(resolve, 5));
      open--;
      return contact();
    };
    const form = () => ({ ...otherForm(), dealer: aamotorpdx, email: `${randomUUID()}@example.com`, suspicion: "TOO_FAST" as const });
    const flood = Array.from({ length: 300 }, () => saveOnce(form(), slow));
    const start = Date.now();
    expect((await saveOnce(otherForm(), contact)).result.ok).toBe(true);
    expect(Date.now() - start).toBeLessThan(2 * SECOND);
    await Promise.all(flood);
    expect(most).toBe(1);
  }, 30_000);

  test("a form that waits too long for its turn is told so, and nothing of it is saved", async () => {
    await startCounting(5 * MINUTE);
    // As if another server held this dealer's lock.
    vi.spyOn(prisma, "$transaction").mockImplementation((async (run: (tx: unknown) => Promise<unknown>) =>
      run({ $queryRaw: async () => [{ isOurs: false }] })) as never);
    const output = await consoleOf(async () => {
      const result = await submitLead(lead());
      expect(result).toEqual({ ok: false, errors: { form: UNCONFIRMED } });
      await runAfter();
    });
    expect(output).toContain("busy");
    expect(output).not.toMatch(/testy/i);
    vi.restoreAllMocks();
    expect(await prisma.lead.count()).toBe(0);
    expect(await prisma.refusedForms.findMany()).toMatchObject([{ rule: "BUSY", forms: 1 }]);
  });

  test.each(["$queryRaw", "$transaction"] as const)("forms whose %s never ends are answered in time, and the next one is saved", async (call) => {
    const spy = vi.spyOn(prisma, call).mockReturnValue(new Promise(() => {}) as never);
    const start = Date.now();
    const output = await consoleOf(async () => {
      const answers = await Promise.all(Array.from({ length: 3 }, () => submitLead(lead({ email: `${randomUUID()}@example.com` }))));
      for (const answer of answers) expect(answer).toEqual({ ok: false, errors: { form: UNCONFIRMED } });
    });
    expect(Date.now() - start).toBeLessThan(10 * SECOND);
    expect(output).toContain("timeout");
    spy.mockRestore();
    expect(await outcomeOf(lead())).toBe("sent");
    expect(await prisma.lead.count()).toBe(1);
  }, 20_000);

  test("a lead that is saved after the shopper got an answer is still processed, and sent again it is the same lead", async () => {
    const real = prisma.$transaction.bind(prisma) as (run: unknown, options: unknown) => Promise<unknown>;
    vi.spyOn(prisma, "$transaction").mockImplementationOnce((async (run: unknown, options: unknown) => {
      const saved = await real(run, options);
      await new Promise((resolve) => setTimeout(resolve, 5 * SECOND));
      return saved;
    }) as never);
    const input = lead();
    await startCounting(40 * MINUTE);
    const output = await consoleOf(async () => expect(await submitLead(input)).toEqual({ ok: false, errors: { form: UNCONFIRMED } }));
    expect(output).toContain("Lead not confirmed");
    expect(output).not.toMatch(/could not be saved|refused/);
    const again = await submitLead(input);
    expect(again).toMatchObject({ ok: true, held: false });
    await runAfter();
    expect(provider.steps).toEqual(["reply", "adf", "alert"]);
    expect(await prisma.lead.count()).toBe(1);
    // It was saved, so nothing was refused.
    expect(await prisma.refusedForms.count()).toBe(0);
  }, 20_000);

  test("a form that took too long and was not saved counts as refused once that is known", async () => {
    await startCounting(60 * MINUTE);
    const real = prisma.$transaction.bind(prisma) as (...args: unknown[]) => Promise<unknown>;
    let fail = () => {};
    vi.spyOn(prisma, "$transaction")
      .mockReturnValueOnce(new Promise((_, reject) => void (fail = () => reject(new Error("gone")))) as never)
      .mockImplementation(real as never);
    const output = await consoleOf(async () => {
      expect(await submitLead(lead())).toEqual({ ok: false, errors: { form: UNCONFIRMED } });
      expect(await prisma.refusedForms.count()).toBe(0);
      fail();
      await runAfter();
    });
    expect(output).toContain("Forms refused");
    expect(await prisma.refusedForms.findMany()).toMatchObject([{ rule: "BUSY", forms: 1 }]);
  }, 20_000);

  test("an application that is saved late keeps its scan: nothing is deleted before the saving is over", async () => {
    const real = prisma.$transaction.bind(prisma) as (...args: unknown[]) => Promise<unknown>;
    let save = () => {};
    // As if the database took its time before it began.
    vi.spyOn(prisma, "$transaction")
      .mockImplementationOnce(((...args: unknown[]) => new Promise((resolve, reject) => void (save = () => real(...args).then(resolve, reject)))) as never)
      .mockImplementation(real as never);
    await consoleOf(async () => {
      expect((await submitCreditApp(finance({ idScan: scans.jpeg() }))).ok).toBe(false);
      // Side by side, as Next does it.
      const rest = Promise.all(after.mock.calls.splice(0).map(([task]) => task()));
      await new Promise((resolve) => setTimeout(resolve, 300));
      expect([bucket.objects.size, await prisma.idScanUpload.count()]).toEqual([1, 1]);
      save();
      await rest;
    });
    const { idScanKey } = await prisma.creditApp.findFirstOrThrow();
    expect([...bucket.objects.keys()]).toEqual([idScanKey]);
    expect(await prisma.idScanUpload.count()).toBe(0);
  }, 20_000);

  test("an application whose saving fails late leaves no scan behind", async () => {
    const real = prisma.$transaction.bind(prisma) as (...args: unknown[]) => Promise<unknown>;
    let fail = () => {};
    vi.spyOn(prisma, "$transaction")
      .mockReturnValueOnce(new Promise((_, reject) => void (fail = () => reject(new Error("gone")))) as never)
      .mockImplementation(real as never);
    await consoleOf(async () => {
      expect((await submitCreditApp(finance({ idScan: scans.jpeg() }))).ok).toBe(false);
      const rest = Promise.all(after.mock.calls.splice(0).map(([task]) => task()));
      fail();
      await rest;
    });
    expect([bucket.objects.size, await prisma.idScanUpload.count(), await prisma.creditApp.count()]).toEqual([0, 0, 0]);
  }, 20_000);

  test("refusals that can't be written are kept for the next time, in their own ten minutes", async () => {
    await startCounting(20 * MINUTE);
    const upsert = vi.spyOn(prisma.refusedForms, "upsert").mockRejectedValue(Object.assign(new Error("x"), { code: "P1001" }));
    const output = await consoleOf(async () => {
      for (let i = 0; i < 3; i++) noteRefusal("another-dealer", "SAME_EMAIL");
      await runAfter();
      expect(await prisma.refusedForms.count()).toBe(0);
      upsert.mockRestore();
      vi.setSystemTime(Date.now() + HOUR);
      noteRefusal("another-dealer", "SAME_EMAIL");
      await runAfter();
    });
    expect(output).toContain("P1001");
    const rows = await prisma.refusedForms.findMany({ orderBy: { startsAt: "asc" } });
    expect(rows.map(({ forms }) => forms)).toEqual([3, 1]);
    expect(rows[1].startsAt.getTime() - rows[0].startsAt.getTime()).toBe(HOUR);
  });

  test("a database that is gone for long doesn't fill the memory with refusals", async () => {
    await startCounting(30 * MINUTE);
    const upsert = vi.spyOn(prisma.refusedForms, "upsert").mockRejectedValue(Object.assign(new Error("x"), { code: "P1001" }));
    await consoleOf(async () => {
      for (let i = 0; i < MOST_UNCOUNTED + 50; i++) {
        vi.setSystemTime(Date.now() + HOUR);
        noteRefusal("another-dealer", "SAME_EMAIL");
      }
      upsert.mockRestore();
      await runAfter();
    });
    // The newest ones: /admin shows the last 24 hours.
    expect(await prisma.refusedForms.count()).toBe(MOST_UNCOUNTED);
    expect(await prisma.refusedForms.count({ where: { startsAt: { gt: new Date(Date.now() - HOUR) } } })).toBe(1);
  }, 20_000);

  test("refusals are counted by dealer, ten minutes and rule, and a flood writes one line to the log", async () => {
    await startCounting(10 * MINUTE);
    await there(500, { heldReason: "TOO_FAST" });
    await there(20, { email: "testy@example.com" });
    const output = await consoleOf(async () => {
      for (let i = 0; i < 30; i++) expect(await outcomeOf(spam())).toBe("refused");
      expect(await outcomeOf(lead())).toBe("refused");
      await runAfter();
    });
    const lines = output.split("\n").filter((line) => line === "'Forms refused'");
    expect(lines).toHaveLength(2);
    for (const text of [DEALER, "dealer_hour", "same_email"]) expect(output).toContain(text);
    expect(output).not.toMatch(/example\.com|testy|203\.0\.113/i);
    const rows = await prisma.refusedForms.findMany({ orderBy: { forms: "asc" } });
    expect(rows).toEqual([
      { dealerSlug: DEALER, startsAt: expect.any(Date), rule: "SAME_EMAIL", forms: 1 },
      { dealerSlug: DEALER, startsAt: expect.any(Date), rule: "DEALER_HOUR", forms: 30 },
    ]);
    expect(rows[0].startsAt.getTime() % (10 * MINUTE)).toBe(0);
  });
});

describe("the purge", () => {
  test("forgets the visitor's key long before 48 hours, and only that", async () => {
    await there(1, { visitorKey: "old", createdAt: ago(61 * MINUTE), email: "old@example.com" });
    await there(1, { visitorKey: "counts", createdAt: ago(59 * MINUTE), email: "new@example.com" });
    expect(await purgeCreditApps()).toMatchObject({ visitorKeys: 1, failed: 0 });
    const rows = await prisma.lead.findMany({ orderBy: { createdAt: "asc" }, select: { email: true, visitorKey: true } });
    expect(rows).toEqual([{ email: "old@example.com", visitorKey: null }, { email: "new@example.com", visitorKey: "counts" }]);
  });

  test("deletes the counts of refused forms after 30 days", async () => {
    const hour = (daysAgo: number) => new Date(Math.floor((Date.now() - daysAgo * 24 * HOUR) / HOUR) * HOUR);
    const row = { dealerSlug: DEALER, rule: "BUSY" as const, forms: 1 };
    await prisma.refusedForms.createMany({ data: [{ ...row, startsAt: hour(31) }, { ...row, startsAt: hour(29) }] });
    expect(await purgeCreditApps()).toMatchObject({ refusalCounts: 1, failed: 0 });
    expect(await prisma.refusedForms.findMany()).toEqual([{ ...row, startsAt: hour(29) }]);
  });

  test("says so if it can't", async () => {
    vi.spyOn(prisma.lead, "updateMany").mockRejectedValueOnce(Object.assign(new Error("203.0.113.10"), { code: "P1001" }));
    const output = await consoleOf(async () => expect(await purgeCreditApps()).toMatchObject({ failed: 1, codes: ["P1001"] }));
    expect(output).not.toContain("203.0.113");
  });
});

describe("the email about held leads", () => {
  const hold = (count: number, extra: Partial<Prisma.LeadCreateManyInput> = {}) =>
    there(count, { heldReason: "TOO_FAST", firstName: "Cheap-Pills", message: "Buy now", replyStatus: "PENDING", adfStatus: "PENDING", dealerAlertStatus: "PENDING", ...extra });
  /** Moves everything about the notices into the past instead of waiting. */
  const pass = async (ms: number) => {
    for (const { id, createdAt, lastTriedAt, nextAttemptAt } of await prisma.notice.findMany()) {
      const earlier = (date: Date) => new Date(date.getTime() - ms);
      await prisma.notice.update({
        where: { id },
        data: { createdAt: earlier(createdAt), lastTriedAt: earlier(lastTriedAt), nextAttemptAt: nextAttemptAt && earlier(nextAttemptAt) },
      });
    }
  };

  test("none without held leads, or for another dealer's", async () => {
    await there(3);
    await hold(2, { dealerSlug: "other" });
    expect(await sendHeldNotices()).toBe(0);
    expect(provider.requests).toEqual([]);
  });

  test("one for many held leads, with their number, a link and nothing a shopper typed; again an hour later", async () => {
    await hold(7);
    expect(await sendHeldNotices()).toBe(1);
    expect(await sendHeldNotices()).toBe(0);
    await hold(30);
    await pass(59 * MINUTE);
    expect(await sendHeldNotices()).toBe(0);
    expect(provider.delivered).toHaveLength(1);
    const [first] = provider.delivered;
    expect(first).toMatchObject({ to: ["sales@dealer.example.com"], from: "A&A MOTOR PDX <sales@platform.example.com>", subject: "7 leads held on your website" });
    expect(first.text).toContain("https://app.platform.example.com/portal");
    expect(JSON.stringify(first)).not.toMatch(/Cheap|Pills|Buy|@example\.com/);
    expect(first.replyTo).toBeUndefined();

    await pass(2 * MINUTE);
    expect(await sendHeldNotices()).toBe(1);
    expect(provider.delivered.map(({ subject }) => subject)).toEqual(["7 leads held on your website", "30 leads held on your website"]);
    await pass(2 * HOUR);
    expect(await sendHeldNotices()).toBe(0); // nothing new
  });

  test("one lead is not called leads", async () => {
    await hold(1);
    await sendHeldNotices();
    expect(provider.delivered[0].subject).toBe("1 lead held on your website");
  });

  test("of jobs started together only the first finds leads to tell about", async () => {
    await hold(3);
    await Promise.all([sendHeldNotices(), sendHeldNotices(), sendHeldNotices()]);
    expect(provider.requests).toHaveLength(1);
  });

  test("after an unclear failure the same text goes out again with the same key", async () => {
    await hold(2);
    provider.after = () => {
      throw new EmailFailure("timeout", { mayHaveGone: true });
    };
    const output = await consoleOf(async () => expect(await sendHeldNotices()).toBe(0));
    expect(output).toContain("timeout");
    provider.after = () => {};
    await hold(5);
    expect(await sendHeldNotices()).toBe(0); // not due yet
    await pass(MINUTE);
    expect(await sendHeldNotices()).toBe(1);
    expect(provider.requests[1]).toEqual(provider.requests[0]);
    expect(provider.delivered).toHaveLength(1);
  });

  test("a job that died after claiming is followed by another once its time is over", async () => {
    await hold(2);
    await sendHeldNotices();
    // As if it had died just before noting that the email went out.
    await prisma.notice.updateMany({ data: { sentAt: null, nextAttemptAt: ago(1) } });
    expect(await sendHeldNotices()).toBe(1);
    expect(provider.delivered).toHaveLength(1);
  });

  test("given up after 6 attempts, its leads are in the next one", async () => {
    await hold(2);
    provider.before = () => {
      throw new EmailFailure("resend_422");
    };
    await consoleOf(async () => {
      for (let i = 0; i < 9; i++) {
        await sendHeldNotices();
        await pass(59 * MINUTE);
        await prisma.notice.updateMany({ where: { nextAttemptAt: { not: null } }, data: { nextAttemptAt: new Date(0) } });
        if (provider.requests.length === 6) break;
      }
    });
    expect(provider.requests).toHaveLength(6);
    provider.before = () => {};
    await hold(1);
    expect(await sendHeldNotices()).toBe(0); // within the hour
    await pass(2 * MINUTE);
    expect(await sendHeldNotices()).toBe(1);
    expect(provider.delivered.map(({ subject }) => subject)).toEqual(["3 leads held on your website"]);
  });

  test("a broken database doesn't throw into the job, and only a code is logged", async () => {
    vi.spyOn(prisma, "$transaction").mockRejectedValueOnce(Object.assign(new Error("testy@example.com"), { code: "P1001" }));
    const output = await consoleOf(async () => expect(await sendHeldNotices()).toBe(0));
    expect(output).toContain("P1001");
    expect(output).not.toContain("testy");
  });
});
