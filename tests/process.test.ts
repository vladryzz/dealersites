import { randomUUID } from "node:crypto";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { prisma } from "@/db/client";
import type { DealerConfig } from "@/dealers/schema";
import { PLACEHOLDER } from "@/dealers/schema";
import type { Prisma } from "@/generated/prisma/client";
import { EMAIL_TIMEOUT_MS, EmailFailure, setEmailTransport } from "@/leads/email";
import { REVIEW_PROMPT } from "@/leads/review";
import { resetDb } from "./helpers/db";
import { FakeProvider, hang, stepOf } from "./helpers/email";
import { email, focus } from "./helpers/reply";

const config = vi.hoisted(() => ({ dealer: undefined as unknown as DealerConfig }));
vi.mock("@/dealers", async (original) => {
  const real = await original<typeof import("@/dealers")>();
  return {
    ...real,
    getDealer: (slug: string) => {
      real.getDealer(slug);
      return config.dealer;
    },
  };
});
const { getDealer } = await vi.importActual<typeof import("@/dealers")>("@/dealers");
const { LEASE_MS, processLead, RETRY_DELAYS_MINUTES } = await import("@/leads/process");
const { LEADS_PER_RUN, retryDueLeads } = await import("@/leads/retry");

const MINUTE = 60_000;
const SLUG = "aamotorpdx";
const AI_REPLY = email(
  "Thanks for your message. Our team will read it and follow up with you personally to answer any questions.\n\n" +
    "You can also call us at (503) 386-2867 or stop by. Our hours are Monday to Friday 10 AM to 6 PM and Saturday 10 AM to 3 PM.",
);

/** Answers both of writeReply's calls, or does whatever `create` says. */
function fakeClaude(create?: () => Promise<never>) {
  const spy = vi.fn(async (params: { system?: unknown }) => {
    if (create) return create();
    const text = JSON.stringify(params.system === REVIEW_PROMPT ? { ok: true, reason: "ok" } : AI_REPLY);
    return { stop_reason: "end_turn" as const, content: [{ type: "text" as const, text, citations: null }] };
  });
  return { create: spy, claude: { beta: { messages: { create: spy } } } };
}

const newLead = (extra: Partial<Prisma.LeadUncheckedCreateInput> = {}) =>
  prisma.lead.create({
    data: {
      dealerSlug: SLUG,
      type: "CONTACT",
      idempotencyKey: randomUUID(),
      firstName: "Testy",
      lastName: "McSample",
      email: "testy@example.com",
      phone: "503-555-0100",
      message: "Are you open Saturday?",
      ...extra,
    },
  });
const addCar = () =>
  prisma.vehicle.create({
    data: {
      dealerSlug: SLUG, vin: "TESTVIN0000000001", stockNumber: "STOCK-77", year: 2020, make: "Honda", model: "Civic",
      trim: "EX", price: 18995, mileage: 42100, bodyType: "CAR",
    },
  });
const read = (id: string) => prisma.lead.findUniqueOrThrow({ where: { id } });
/** Lets the waiting time, or a dead run's lease, pass. */
const makeDue = (id: string) => prisma.lead.update({ where: { id }, data: { nextAttemptAt: new Date(0) } });

const FAKED = ["setTimeout", "clearTimeout", "Date"] as const;
/** Waits with real I/O but no fake time until `ready`, so database work isn't counted as time. */
async function until(ready: () => unknown) {
  for (let i = 0; i < 20_000; i++) {
    if (ready()) return;
    await new Promise((resolve) => setImmediate(resolve));
  }
  throw new Error("Nothing happened");
}
const refuse = (step: string, error: () => Error) => (m: Parameters<typeof stepOf>[0]) => {
  if (stepOf(m) === step) throw error();
};

let provider: FakeProvider;
let warn: ReturnType<typeof vi.spyOn>;
let error: ReturnType<typeof vi.spyOn>;
beforeEach(async () => {
  await resetDb();
  const real = getDealer(SLUG);
  config.dealer = {
    ...real,
    dealercenter: { ...real.dealercenter, leadEmail: "adf@dealercenter.example.com" },
    notifyEmails: ["sales@dealer.example.com", "owner@dealer.example.com"],
  };
  provider = new FakeProvider();
  setEmailTransport(provider.send);
  vi.stubEnv("PLATFORM_SENDING_DOMAIN", "platform.example.com");
  vi.stubEnv("ANTHROPIC_API_KEY", "");
  vi.stubEnv("AI_REPLIES", "");
  warn = vi.spyOn(console, "warn").mockImplementation(() => {});
  error = vi.spyOn(console, "error").mockImplementation(() => {});
});
afterEach(() => {
  vi.useRealTimers();
  setEmailTransport(null);
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe("a run where everything works", () => {
  test("sends reply, ADF to dealercenter.leadEmail, alert to notifyEmails", async () => {
    const car = await addCar();
    const { claude } = fakeClaude();
    const { id } = await newLead({ type: "VEHICLE", vehicleId: car.id });
    await processLead(id, { claude });

    expect(provider.steps).toEqual(["reply", "adf", "alert"]);
    const from = "A&A MOTOR PDX <sales@platform.example.com>";
    expect(provider.step("reply")).toEqual({
      from, to: ["testy@example.com"], replyTo: "sales@dealer.example.com", ...AI_REPLY, idempotencyKey: `lead/${id}/reply`,
    });
    expect(provider.step("adf")).toMatchObject({ from, to: ["adf@dealercenter.example.com"], idempotencyKey: `lead/${id}/adf` });
    expect(provider.step("adf").text).toMatch(/^<\?xml[^]*<vin>TESTVIN0000000001<\/vin>/);
    const alert = provider.step("alert");
    expect(alert).toMatchObject({
      from,
      to: ["sales@dealer.example.com", "owner@dealer.example.com"],
      replyTo: "testy@example.com",
      subject: "New lead (Car question): Testy McSample — 2020 Honda Civic EX",
      idempotencyKey: `lead/${id}/alert`,
    });
    expect(alert.text).toContain("> " + AI_REPLY.text.split("\n")[0]);
    expect(alert.text).not.toContain("NOT");

    const row = await read(id);
    expect(row).toMatchObject({
      replyStatus: "SENT", adfStatus: "SENT", dealerAlertStatus: "SENT", attempts: 1, lastError: null, nextAttemptAt: null,
      replySource: "AI", replySubject: AI_REPLY.subject, replyText: AI_REPLY.text, adfText: null, alertSubject: null, alertText: null,
    });
    expect(row.replySentAt!.getTime()).toBeGreaterThanOrEqual(row.createdAt.getTime());
    expect(warn).not.toHaveBeenCalled();
    expect(error).not.toHaveBeenCalled();
  });

  test("processLead twice sends one reply", async () => {
    const { claude, create } = fakeClaude();
    const { id } = await newLead();
    await processLead(id, { claude });
    await processLead(id, { claude });
    expect(provider.requests).toHaveLength(3);
    expect(create).toHaveBeenCalledTimes(2); // written and reviewed, once
  });

  test("an unknown lead is ignored", async () => {
    await expect(processLead("nope")).resolves.toBeUndefined();
    expect(provider.requests).toEqual([]);
  });

  test("a template in place of Claude's reply is stored with its reason", async () => {
    const { id } = await newLead();
    await processLead(id, { claude: fakeClaude(() => Promise.reject(new Error("testy@example.com"))).claude });
    expect(await read(id)).toMatchObject({ replyStatus: "SENT", replySource: "TEMPLATE", replyReason: "api_error" });
    const two = await newLead();
    await processLead(two.id, { claude: fakeClaude().claude });
    expect(await read(two.id)).toMatchObject({ replySource: "AI", replyReason: null });
  });

  test("the car of a credit application is in the alert and the ADF, but not in the reply", async () => {
    vi.stubEnv("AI_REPLIES", "off");
    const car = await addCar();
    const { id } = await newLead({ type: "FINANCE", vehicleId: car.id });
    await processLead(id);
    expect(provider.step("reply").text).not.toMatch(/Civic|18,995/);
    expect(provider.step("adf").text).toContain("<vin>TESTVIN0000000001</vin>");
    expect(provider.step("alert").text).toContain("2020 Honda Civic EX");
    expect(provider.step("alert").subject).toBe("New lead (Financing): Testy McSample — 2020 Honda Civic EX");
  });

  test("AI_REPLIES=off uses the template without trying Claude or logging", async () => {
    vi.stubEnv("AI_REPLIES", "off");
    const { claude, create } = fakeClaude();
    const { id } = await newLead();
    await processLead(id, { claude });
    expect(create).not.toHaveBeenCalled();
    expect(await read(id)).toMatchObject({ replyStatus: "SENT", replySource: "TEMPLATE", replyReason: "off" });
    expect(warn).not.toHaveBeenCalled();
  });
});

describe("more than one run on a lead", () => {
  test("of runs started together only one takes the lead", async () => {
    const { claude, create } = fakeClaude();
    const { id } = await newLead();
    await Promise.all(Array.from({ length: 6 }, () => processLead(id, { claude })));
    expect(provider.requests.map(stepOf)).toEqual(["reply", "adf", "alert"]);
    expect(create).toHaveBeenCalledTimes(2);
    expect((await read(id)).attempts).toBe(1);
  });

  test("the cron leaves a lead alone while the first run works on it", async () => {
    vi.useFakeTimers({ toFake: [...FAKED] });
    const { claude, create } = fakeClaude(hang);
    const { id } = await newLead({ createdAt: new Date(Date.now() - 50_000) });
    const run = processLead(id, { claude });
    await until(() => create.mock.calls.length);
    await retryDueLeads();
    expect(provider.requests).toEqual([]);
    expect((await read(id)).attempts).toBe(1);
    await vi.advanceTimersByTimeAsync(10_000);
    await run;
    expect(provider.steps).toEqual(["reply", "adf", "alert"]);
  });

  test("a run that lost its lease sends nothing more", async () => {
    let answer = () => {};
    const slow = fakeClaude(() => new Promise((_resolve, reject) => (answer = () => reject(new Error("late")))));
    const { id } = await newLead();
    const first = processLead(id, { claude: slow.claude });
    await until(() => slow.create.mock.calls.length);
    await makeDue(id);
    await processLead(id, { claude: fakeClaude().claude });
    answer();
    await first;
    expect(provider.requests.map(stepOf)).toEqual(["reply", "adf", "alert"]);
    expect(await read(id)).toMatchObject({ replySource: "AI", attempts: 2, nextAttemptAt: null, lastError: null });
  });

  test("a crash between writing and sending the reply sends the saved text, without asking Claude again", async () => {
    vi.useFakeTimers({ toFake: [...FAKED] }); // the first run never gets past its first send
    const { id } = await newLead();
    provider.before = hang;
    void processLead(id, { claude: fakeClaude().claude });
    await until(() => provider.requests.length);
    expect(await read(id)).toMatchObject({ replyStatus: "PENDING", replyText: AI_REPLY.text });

    await processLead(id); // the lease still holds
    expect(provider.requests).toHaveLength(1);

    vi.setSystemTime(Date.now() + LEASE_MS);
    provider.before = () => {};
    const { claude, create } = fakeClaude();
    await processLead(id, { claude });
    expect(create).not.toHaveBeenCalled();
    expect(provider.steps).toEqual(["reply", "adf", "alert"]);
    expect(provider.requests[1]).toEqual(provider.requests[0]);
    expect(await read(id)).toMatchObject({ replyStatus: "SENT", replySource: "AI", attempts: 2 });
  });

  test.each(["reply", "adf", "alert"])("a crash after the %s was sent but before that is saved delivers it once", async (step) => {
    vi.useFakeTimers({ toFake: [...FAKED] });
    const car = await addCar();
    const { id } = await newLead({ type: "VEHICLE", vehicleId: car.id });
    provider.after = (m) => (stepOf(m) === step ? hang() : undefined);
    void processLead(id, { claude: fakeClaude().claude });
    await until(() => provider.steps.includes(step));

    // Meanwhile the feed changes the car, which must not change an email that may be out already.
    await prisma.vehicle.update({ where: { id: car.id }, data: { trim: "Touring" } });
    vi.setSystemTime(Date.now() + LEASE_MS);
    provider.after = () => {};
    await processLead(id);
    expect(provider.steps).toEqual(["reply", "adf", "alert"]);
    expect(await read(id)).toMatchObject({
      replyStatus: "SENT", adfStatus: "SENT", dealerAlertStatus: "SENT", nextAttemptAt: null, lastError: null,
    });
  });
});

describe("the 30 second promise", () => {
  /** Runs a lead on a fake clock that stands still during database work. */
  async function timed(claude: ReturnType<typeof fakeClaude>, steps: (() => Promise<unknown>)[]) {
    const { id, createdAt } = await newLead({ createdAt: new Date() });
    let finished = false;
    const run = processLead(id, { claude: claude.claude }).then(() => (finished = true));
    for (const step of steps) await step();
    await until(() => finished);
    await run;
    const row = await read(id);
    return { row, seconds: row.replySentAt && (row.replySentAt.getTime() - createdAt.getTime()) / 1000 };
  }
  beforeEach(() => {
    vi.useFakeTimers({ toFake: [...FAKED] });
  });

  test("meets 30s SLA with hung Claude", async () => {
    const claude = fakeClaude(hang);
    const { row, seconds } = await timed(claude, [
      () => until(() => claude.create.mock.calls.length),
      () => vi.advanceTimersByTimeAsync(10_000),
    ]);
    expect(row).toMatchObject({ replyStatus: "SENT", replySource: "TEMPLATE" });
    expect(seconds).toBe(10);
    expect(provider.steps).toEqual(["reply", "adf", "alert"]);
  });

  test.each([
    [12, "timeout", 9], // 30 less 8 for sending and 1 to spare
    [17, "timeout", 4],
    [22, "no_time", 0],
  ])("Claude gets only the time that is left when the run starts %i seconds late", async (late, reason, seconds) => {
    const { id } = await newLead({ createdAt: new Date(Date.now() - late * 1000) });
    const claude = fakeClaude(hang);
    const started = Date.now();
    const run = processLead(id, { claude: claude.claude });
    if (seconds > 0) {
      await until(() => claude.create.mock.calls.length);
      await vi.advanceTimersByTimeAsync(seconds * 1000);
    }
    await run;
    expect(Date.now() - started).toBe(seconds * 1000);
    expect(claude.create).toHaveBeenCalledTimes(seconds > 0 ? 1 : 0);
    expect(await read(id)).toMatchObject({ replyStatus: "SENT", replySource: "TEMPLATE", replyReason: reason });
  });

  test("the review gets only what the writing left", async () => {
    const { id } = await newLead({ createdAt: new Date(Date.now() - 12_000) });
    let calls = 0;
    const claude = fakeClaude();
    claude.create.mockImplementation(async () => {
      if (++calls === 2) return hang();
      await new Promise((resolve) => setTimeout(resolve, 7_000));
      return { stop_reason: "end_turn", content: [{ type: "text", text: JSON.stringify(AI_REPLY), citations: null }] };
    });
    const run = processLead(id, { claude: claude.claude });
    await until(() => calls === 1);
    await vi.advanceTimersByTimeAsync(7_000);
    await until(() => calls === 2);
    await vi.advanceTimersByTimeAsync(2_000);
    await run;
    expect(await read(id)).toMatchObject({ replyStatus: "SENT", replyReason: "review_timeout" });
  });

  test("once the 30 seconds are over, Claude gets its usual time again", async () => {
    const { id } = await newLead({ createdAt: new Date(Date.now() - 60_000) });
    await processLead(id, { claude: fakeClaude().claude });
    expect(await read(id)).toMatchObject({ replyStatus: "SENT", replySource: "AI" });
  });

  test("a hung send is repeated if that can still end in time", async () => {
    let calls = 0;
    provider.before = (m) => (stepOf(m) === "reply" && ++calls === 1 ? hang() : undefined);
    const { row, seconds } = await timed(fakeClaude(), [
      () => until(() => calls === 1),
      () => vi.advanceTimersByTimeAsync(EMAIL_TIMEOUT_MS),
    ]);
    expect(row).toMatchObject({ replyStatus: "SENT", attempts: 1, lastError: null });
    expect(seconds).toBe(8);
    expect(provider.requests[1]).toEqual(provider.requests[0]);
  });

  test("a refusal because of too many requests is repeated after a second", async () => {
    let calls = 0;
    provider.before = (m) => {
      if (stepOf(m) === "reply" && ++calls === 1) throw new EmailFailure("resend_429", { retryNow: true, isBusy: true });
    };
    const timers = vi.getTimerCount();
    const { row, seconds } = await timed(fakeClaude(), [
      () => until(() => calls === 1 && vi.getTimerCount() > timers),
      () => vi.advanceTimersByTimeAsync(999),
      async () => expect(calls).toBe(1),
      () => vi.advanceTimersByTimeAsync(1),
    ]);
    expect(row).toMatchObject({ replyStatus: "SENT", attempts: 1 });
    expect(seconds).toBe(1);
    expect(provider.requests.map(stepOf)).toEqual(["reply", "reply", "adf", "alert"]);
  });

  test("still in time when the review hangs and the provider is as slow as it may be", async () => {
    let calls = 0;
    const claude = fakeClaude();
    claude.create.mockImplementation(async () => {
      if (++calls === 2) return hang();
      await new Promise((resolve) => setTimeout(resolve, 9_999));
      return { stop_reason: "end_turn", content: [{ type: "text", text: JSON.stringify(AI_REPLY), citations: null }] };
    });
    provider.before = (m) => stepOf(m) === "reply" && new Promise((resolve) => setTimeout(resolve, EMAIL_TIMEOUT_MS - 1));
    const { row, seconds } = await timed(claude, [
      () => until(() => calls === 1),
      () => vi.advanceTimersByTimeAsync(9_999),
      () => until(() => calls === 2),
      () => vi.advanceTimersByTimeAsync(6_000),
      () => until(() => provider.requests.length),
      () => vi.advanceTimersByTimeAsync(EMAIL_TIMEOUT_MS - 1),
    ]);
    expect(row).toMatchObject({ replyStatus: "SENT", replySource: "TEMPLATE" });
    expect(seconds).toBe(23.998);
  });

  test("a fast temporary failure is tried once more right away, with the same email and key", async () => {
    let calls = 0;
    provider.before = () => {
      if (++calls === 1) throw new EmailFailure("resend_503", { retryNow: true, mayHaveGone: true });
    };
    const { row, seconds } = await timed(fakeClaude(), []);
    expect(row).toMatchObject({ replyStatus: "SENT", attempts: 1, lastError: null });
    expect(seconds).toBeLessThan(30);
    expect(provider.requests.map(stepOf)).toEqual(["reply", "reply", "adf", "alert"]);
    expect(provider.requests[1]).toEqual(provider.requests[0]);
  });

  test("only once, and not for a refusal", async () => {
    provider.before = refuse("reply", () => new EmailFailure("network", { retryNow: true, mayHaveGone: true }));
    await timed(fakeClaude(), []);
    expect(provider.requests.map(stepOf)).toEqual(["reply", "reply", "adf", "alert"]);

    provider.requests = [];
    provider.before = refuse("reply", () => new EmailFailure("resend_422"));
    await timed(fakeClaude(), []);
    expect(provider.requests.map(stepOf)).toEqual(["reply", "adf", "alert"]);
  });

  test("not when a second try could end after 30 seconds", async () => {
    const { id } = await newLead({ createdAt: new Date(Date.now() - 22_001) });
    provider.before = refuse("reply", () => new EmailFailure("network", { retryNow: true, mayHaveGone: true }));
    await processLead(id, { claude: fakeClaude().claude });
    expect(provider.requests.map(stepOf)).toEqual(["reply", "adf", "alert"]);
  });

  test("a hung email provider ends each step after 8 seconds, all within the lease", async () => {
    provider.before = hang;
    const claude = fakeClaude(hang);
    const started = Date.now();
    const sends = (count: number) => [
      () => until(() => provider.requests.length === count),
      () => vi.advanceTimersByTimeAsync(EMAIL_TIMEOUT_MS),
    ];
    const { row } = await timed(claude, [
      () => until(() => claude.create.mock.calls.length),
      () => vi.advanceTimersByTimeAsync(10_000),
      ...sends(1), ...sends(2), ...sends(3), ...sends(4),
    ]);
    expect(Date.now() - started).toBe(42_000);
    expect(LEASE_MS).toBeGreaterThan(60_000);
    expect(provider.requests.map(stepOf)).toEqual(["reply", "reply", "adf", "alert"]);
    expect(row).toMatchObject({
      replyStatus: "PENDING", adfStatus: "PENDING", dealerAlertStatus: "PENDING", replySentAt: null,
      lastError: "reply:timeout, adf:timeout, alert:timeout",
    });
  });
});

describe("a step that fails", () => {
  test("ADF failure does not block reply; retry later sends ADF only", async () => {
    provider.before = refuse("adf", () => new EmailFailure("resend_500", { retryNow: true, mayHaveGone: true }));
    const { id } = await newLead();
    await processLead(id, { claude: fakeClaude().claude });
    expect(provider.steps).toEqual(["reply", "alert"]);
    expect(provider.step("alert").text).toContain("We could not confirm that DealerCenter got this lead.");
    expect(provider.step("alert").text).not.toContain("NOT ANSWERED");
    const first = await read(id);
    expect(first).toMatchObject({ replyStatus: "SENT", adfStatus: "PENDING", dealerAlertStatus: "SENT", lastError: "adf:resend_500" });

    provider.requests = [];
    provider.before = () => {};
    await makeDue(id);
    await processLead(id);
    expect(provider.requests.map(stepOf)).toEqual(["adf"]);
    expect(await read(id)).toMatchObject({
      adfStatus: "SENT", attempts: 2, lastError: null, nextAttemptAt: null, replySentAt: first.replySentAt,
    });
  });

  test("the alert still goes out when reply and ADF fail, and is not sent again when the reply goes out later", async () => {
    provider.before = (m) => {
      if (stepOf(m) !== "alert") throw new EmailFailure("resend_422");
    };
    const { id } = await newLead();
    await processLead(id, { claude: fakeClaude().claude });
    expect(provider.steps).toEqual(["alert"]);
    expect(provider.step("alert").text).toContain("The shopper has NOT been answered yet.");
    expect(provider.step("alert").text).toContain("DealerCenter has NOT received this lead.");

    provider.before = () => {};
    await makeDue(id);
    const { claude, create } = fakeClaude();
    await processLead(id, { claude });
    expect(provider.steps).toEqual(["alert", "reply", "adf"]);
    expect(create).toHaveBeenCalledTimes(2); // written anew
  });

  test("an alert that was refused is written again, so it tells what is true by then", async () => {
    provider.before = () => {
      throw new EmailFailure("no_transport");
    };
    const { id } = await newLead();
    await processLead(id, { claude: fakeClaude().claude });
    expect(await read(id)).toMatchObject({
      lastError: "reply:no_transport, adf:no_transport, alert:no_transport", adfText: null, alertText: null,
      replySubject: null, replyText: null, replySource: null, replyReason: null, replyUnclear: false,
    });
    provider.before = () => {};
    await makeDue(id);
    await processLead(id);
    expect(provider.step("alert").text).not.toContain("NOT ANSWERED");
  });

  describe("a reply that certainly never went out", () => {
    const refused = () => new EmailFailure("resend_422");
    async function changedBetweenAttempts(change: Partial<Prisma.VehicleUpdateInput>, error = refused) {
      vi.stubEnv("AI_REPLIES", "off");
      const car = await addCar();
      provider.before = refuse("reply", error);
      const { id } = await newLead({ type: "VEHICLE", vehicleId: car.id });
      await processLead(id);
      expect(provider.requests[0].text).toContain("is currently listed at $18,995.");
      await prisma.vehicle.update({ where: { id: car.id }, data: change });
      provider.before = () => {};
      await makeDue(id);
      await processLead(id);
      expect(await read(id)).toMatchObject({ replyStatus: "SENT", attempts: 2, replyText: provider.step("reply").text });
      return provider.step("reply").text;
    }

    test("says that the car has sold if it did between two attempts", async () => {
      const text = await changedBetweenAttempts({ status: "SOLD", soldAt: new Date() });
      expect(text).toContain("The 2020 Honda Civic EX has sold.");
      expect(text).not.toMatch(/18,995|is currently listed/);
    });
    test("has the new price", async () => {
      const text = await changedBetweenAttempts({ price: 17500 });
      expect(text).toContain("$17,500");
      expect(text).not.toContain("18,995");
    });
    test("but one that may be out already is repeated word for word", async () => {
      const text = await changedBetweenAttempts({ price: 17500 }, () => new EmailFailure("timeout", { mayHaveGone: true }));
      expect(text).toContain("$18,995");
    });
    test("is written anew too if the run died before sending it", async () => {
      vi.stubEnv("AI_REPLIES", "off");
      const { id } = await newLead({ replySubject: "Old", replyText: "Old", replySource: "AI" });
      await processLead(id);
      expect(provider.step("reply").subject).toBe("About your message");
    });
  });

  test("an alert that may be out already is repeated word for word", async () => {
    provider.before = refuse("reply", () => new EmailFailure("resend_422"));
    provider.after = refuse("alert", () => new EmailFailure("network", { retryNow: true, mayHaveGone: true }));
    const { id } = await newLead();
    await processLead(id, { claude: fakeClaude().claude });
    expect((await read(id)).dealerAlertStatus).toBe("PENDING");
    provider.before = () => {};
    provider.after = () => {};
    await makeDue(id);
    await processLead(id);
    expect(provider.steps.filter((step) => step === "alert")).toEqual(["alert"]);
    expect((await read(id)).dealerAlertStatus).toBe("SENT");
  });

  describe("attempt 1 is unclear, attempt 2 refused, attempt 3 goes through", () => {
    const unclear = () => new EmailFailure("timeout", { mayHaveGone: true });

    test("the alert keeps its text although the reply has gone out since", async () => {
      provider.before = refuse("reply", () => new EmailFailure("resend_422"));
      provider.after = refuse("alert", unclear); // accepted, but the answer is lost
      const { id } = await newLead();
      await processLead(id, { claude: fakeClaude().claude });
      const sent = provider.step("alert");

      provider.before = refuse("alert", () => new EmailFailure("resend_429", { retryNow: true }));
      await makeDue(id);
      await processLead(id);
      expect(await read(id)).toMatchObject({ replyStatus: "SENT", dealerAlertStatus: "PENDING", alertText: sent.text });

      provider.before = provider.after = () => {};
      await makeDue(id);
      await processLead(id);
      expect(provider.requests.at(-1)).toEqual(sent);
      expect(provider.steps.filter((step) => step === "alert")).toHaveLength(1);
      expect(await read(id)).toMatchObject({ dealerAlertStatus: "SENT", lastError: null, alertSubject: null, alertText: null });
    });

    test("the ADF keeps its text although the feed has changed the car since", async () => {
      const car = await addCar();
      provider.after = refuse("adf", unclear);
      const { id } = await newLead({ type: "VEHICLE", vehicleId: car.id });
      await processLead(id, { claude: fakeClaude().claude });
      const sent = provider.step("adf");
      await prisma.vehicle.update({ where: { id: car.id }, data: { trim: "Touring" } });

      provider.before = refuse("adf", () => new EmailFailure("resend_429", { retryNow: true }));
      await makeDue(id);
      await processLead(id);
      expect(await read(id)).toMatchObject({ adfStatus: "PENDING", adfText: sent.text });

      provider.before = provider.after = () => {};
      await makeDue(id);
      await processLead(id);
      expect(provider.requests.at(-1)).toEqual(sent);
      expect(provider.steps.filter((step) => step === "adf")).toHaveLength(1);
      expect(await read(id)).toMatchObject({ adfStatus: "SENT", lastError: null, adfText: null });
    });
  });

  test("the alert remembers an unclear reply, also when a later try is refused", async () => {
    provider.before = (m) => {
      throw stepOf(m) === "reply" ? new EmailFailure("timeout", { mayHaveGone: true }) : new EmailFailure("resend_422");
    };
    const { id } = await newLead();
    await processLead(id, { claude: fakeClaude().claude });
    expect((await read(id)).replyUnclear).toBe(true);
    provider.before = refuse("reply", () => new EmailFailure("resend_429"));
    await makeDue(id);
    await processLead(id);
    expect(provider.step("alert").text).toContain("We could not confirm that the shopper got our reply.");
  });

  test("a quick second try that is refused does not make the first one clear", async () => {
    let calls = 0;
    provider.before = (m) => {
      if (stepOf(m) !== "reply") return;
      throw ++calls === 1 ? new EmailFailure("network", { retryNow: true, mayHaveGone: true }) : new EmailFailure("resend_422");
    };
    const { id } = await newLead();
    await processLead(id, { claude: fakeClaude().claude });
    expect(provider.step("alert").text).toContain("We could not confirm that the shopper got our reply.");
  });

  test("a placeholder address fails its own step only", async () => {
    config.dealer.dealercenter.leadEmail = PLACEHOLDER;
    const one = await newLead();
    await processLead(one.id, { claude: fakeClaude().claude });
    expect(provider.steps).toEqual(["reply", "alert"]);
    expect((await read(one.id)).lastError).toBe("adf:placeholder_address");

    config.dealer.notifyEmails = [PLACEHOLDER];
    const two = await newLead();
    await processLead(two.id, { claude: fakeClaude().claude });
    expect((await read(two.id)).lastError).toBe("adf:placeholder_address, alert:placeholder_address");
    expect(provider.delivered.at(-1)).toMatchObject({ to: ["testy@example.com"] });
    expect(provider.delivered.at(-1)).not.toHaveProperty("replyTo", PLACEHOLDER);
  });

  test("one bad alert address does not keep the lead from the good one", async () => {
    config.dealer.notifyEmails = [PLACEHOLDER, "owner@dealer.example.com"];
    const { id } = await newLead();
    await processLead(id, { claude: fakeClaude().claude });
    expect(provider.step("alert").to).toEqual(["owner@dealer.example.com"]);
    expect(warn.mock.calls).toEqual([["Alert address skipped:", { dealer: SLUG, code: "invalid_address" }]]);
  });

  test("a dealer that no longer exists leaves a code and a retry", async () => {
    const { id } = await newLead({ dealerSlug: "gone" });
    await processLead(id);
    const row = await read(id);
    expect(row.lastError).toBe("run:unknown_dealer");
    expect(row.nextAttemptAt!.getTime()).toBeGreaterThan(Date.now());
  });

  test("lastError and the log hold codes only", async () => {
    provider.before = () => {
      throw new Error("testy@example.com 503-555-0100 McSample said: Are you open Saturday?");
    };
    const { id } = await newLead({ type: "TRADE", tradeInfo: focus });
    await processLead(id, { claude: fakeClaude().claude });
    expect((await read(id)).lastError).toBe("reply:transport_error, adf:transport_error, alert:transport_error");
    const logged = JSON.stringify([...warn.mock.calls, ...error.mock.calls]);
    expect(logged).toContain("reply:transport_error");
    expect(logged).not.toMatch(/testy|McSample|555|Saturday|1FADP/i);
  });

  test("no email ever holds what a finance applicant wrote", async () => {
    const { id } = await newLead({ type: "FINANCE", message: "SSN 123-45-6789 DOB 01/02/1980 income 5200" });
    await processLead(id, { claude: fakeClaude().claude });
    expect(provider.steps).toEqual(["reply", "adf", "alert"]);
    expect(JSON.stringify(provider.delivered)).not.toMatch(/6789|1980|5200/);
    expect(provider.step("adf").text).toContain("Credit application received");
    expect(provider.step("alert").text).toContain(`https://app.platform.example.com/portal/leads/${id}`);
  });
});

describe("retries", () => {
  test("wait about 1, 2, 5, 15 and 60 minutes", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    expect(RETRY_DELAYS_MINUTES).toEqual([1, 2, 5, 15, 60]);
    provider.before = () => {
      throw new EmailFailure("resend_422");
    };
    const { id } = await newLead();
    for (const minutes of RETRY_DELAYS_MINUTES) {
      await processLead(id, { claude: fakeClaude().claude });
      const { nextAttemptAt } = await read(id);
      expect(nextAttemptAt!.getTime() - Date.now()).toBe(minutes * MINUTE);

      const before = provider.requests.length;
      vi.setSystemTime(nextAttemptAt!.getTime() - 1);
      await processLead(id);
      expect(provider.requests).toHaveLength(before);
      vi.setSystemTime(nextAttemptAt!);
    }
    expect((await read(id)).attempts).toBe(5);
  });

  test("marks FAILED after 6 attempts", async () => {
    provider.before = refuse("adf", () => new EmailFailure("resend_422"));
    const { id } = await newLead();
    for (let attempt = 1; attempt <= 6; attempt++) {
      expect((await read(id)).adfStatus).toBe("PENDING");
      await makeDue(id);
      await processLead(id, { claude: fakeClaude().claude });
    }
    expect(await read(id)).toMatchObject({
      replyStatus: "SENT", adfStatus: "FAILED", dealerAlertStatus: "SENT", attempts: 6, lastError: "adf:resend_422", nextAttemptAt: null,
      replyFailedAt: null, adfFailedAt: expect.any(Date), alertFailedAt: null, replySentAt: expect.any(Date), adfSentAt: null, alertSentAt: expect.any(Date),
    });
    expect(error.mock.calls).toEqual([["Lead given up after the last attempt", { lead: id, unsent: ["adf"] }]]);
    await makeDue(id);
    await processLead(id);
    expect(provider.requests.filter((m) => stepOf(m) === "adf")).toHaveLength(6);
  });
});

test("a lead that is given up says which emails certainly never went out", async () => {
  const given = { attempts: 5, replyStatus: "SENT" } as const;
  const refused = () => new EmailFailure("resend_422");
  const lost = () => new EmailFailure("network", { mayHaveGone: true });
  const outcomeOf = async (adf: () => Error, alert: () => Error, extra: object = {}) => {
    provider.before = (m) => {
      refuse("adf", adf)(m);
      refuse("alert", alert)(m);
    };
    const { id } = await newLead({ ...given, ...extra });
    await processLead(id);
    const { adfStatus, dealerAlertStatus, adfUnclear, alertUnclear } = await read(id);
    expect([adfStatus, dealerAlertStatus]).toEqual(["FAILED", "FAILED"]);
    return { adfUnclear, alertUnclear };
  };
  expect(await outcomeOf(refused, refused)).toEqual({ adfUnclear: false, alertUnclear: false });
  expect(await outcomeOf(lost, refused)).toEqual({ adfUnclear: true, alertUnclear: false });
  // Refused this time, but an earlier attempt may have arrived.
  expect(await outcomeOf(refused, refused, { alertSubject: "x", alertText: "x" })).toEqual({ adfUnclear: false, alertUnclear: true });
});

test("a lead that is given up keeps no copy of its ADF or alert", async () => {
  provider.before = (m) => {
    if (stepOf(m) !== "reply") throw new EmailFailure("timeout", { mayHaveGone: true });
  };
  const { id } = await newLead({ attempts: 5 });
  await processLead(id, { claude: fakeClaude().claude });
  expect(await read(id)).toMatchObject({
    adfStatus: "FAILED", dealerAlertStatus: "FAILED", adfText: null, alertSubject: null, alertText: null, replyText: AI_REPLY.text,
  });
});

describe("retryDueLeads", () => {
  const old = (minutes: number, extra: Partial<Prisma.LeadUncheckedCreateInput> = {}) => {
    const at = new Date(Date.now() - minutes * MINUTE);
    return newLead({ createdAt: at, nextAttemptAt: at, ...extra });
  };
  beforeEach(() => vi.stubEnv("AI_REPLIES", "off"));

  test("takes due leads, oldest due first and a bounded number at a time", async () => {
    const ids: string[] = [];
    for (let i = 0; i < LEADS_PER_RUN + 1; i++) ids.unshift((await old(i + 2)).id);
    expect(await retryDueLeads()).toBe(LEADS_PER_RUN);
    const replied = provider.delivered.filter((m) => stepOf(m) === "reply").map((m) => m.idempotencyKey.split("/")[1]);
    expect(replied).toEqual(ids.slice(0, LEADS_PER_RUN));
    expect(await retryDueLeads()).toBe(1);
  });

  test("leaves finished, waiting and brand new leads alone", async () => {
    await old(10, { nextAttemptAt: null });
    await old(10, { nextAttemptAt: new Date(Date.now() + MINUTE) });
    await newLead({ createdAt: new Date(Date.now() - 40_000) }); // its first run may still be about to start
    expect(await retryDueLeads()).toBe(0);
    expect(provider.requests).toEqual([]);
  });

  test("one lead's failure does not stop the others", async () => {
    const bad = await old(5, { dealerSlug: "gone" });
    const good = await old(4);
    await retryDueLeads();
    expect(await read(good.id)).toMatchObject({ replyStatus: "SENT", adfStatus: "SENT", dealerAlertStatus: "SENT" });
    expect((await read(bad.id)).lastError).toBe("run:unknown_dealer");
  });

  test("of a lead whose last attempt died, only what was about to be sent may have arrived", async () => {
    const { id } = await old(90, { attempts: 6, replyStatus: "SENT", adfText: "x" });
    await retryDueLeads();
    expect(await read(id)).toMatchObject({ adfStatus: "FAILED", adfUnclear: true, dealerAlertStatus: "FAILED", alertUnclear: false });
  });

  test("a lead whose last attempt died is closed as FAILED instead of staying open", async () => {
    const { id } = await old(90, { attempts: 6, replyStatus: "SENT", adfText: "x", alertSubject: "x", alertText: "x" });
    expect(await retryDueLeads()).toBe(0);
    expect(await read(id)).toMatchObject({
      replyStatus: "SENT", adfStatus: "FAILED", dealerAlertStatus: "FAILED", lastError: "run:interrupted", nextAttemptAt: null,
      replyFailedAt: null, adfFailedAt: expect.any(Date), alertFailedAt: expect.any(Date),
      adfText: null, alertSubject: null, alertText: null,
    });
    expect(provider.requests).toEqual([]);
    expect(error).toHaveBeenCalledWith("Leads given up after a dead last attempt", { count: 1 });
  });
});
