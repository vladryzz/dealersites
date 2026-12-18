import { randomUUID } from "node:crypto";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { prisma } from "@/db/client";
import type { DealerConfig } from "@/dealers/schema";
import { PLACEHOLDER } from "@/dealers/schema";
import type { Prisma } from "@/generated/prisma/client";
import { EMAIL_TIMEOUT_MS, EmailFailure, setEmailTransport } from "@/leads/email";
import { resetDb } from "./helpers/db";
import { FakeProvider, hang, stepOf } from "./helpers/email";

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
const FOCUS = { year: 2014, make: "Ford", model: "Focus", mileage: 98000, vin: "1FADP3F20EL000000" };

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
  config.dealer = { ...real, dealercenter: { ...real.dealercenter, leadEmail: "adf@dealercenter.example.com" } };
  provider = new FakeProvider();
  setEmailTransport(provider.send);
  vi.stubEnv("PLATFORM_SENDING_DOMAIN", "platform.example.com");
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
  test("sends the ADF to dealercenter.leadEmail, and nothing else", async () => {
    const car = await addCar();
    const { id } = await newLead({ type: "VEHICLE", vehicleId: car.id });
    await processLead(id);

    expect(provider.delivered).toHaveLength(1);
    expect(provider.delivered[0]).toMatchObject({
      from: "A&A MOTOR PDX <sales@platform.example.com>",
      to: ["adf@dealercenter.example.com"],
      subject: "Website lead for A&A MOTOR PDX",
      idempotencyKey: `lead/${id}/adf`,
    });
    expect(provider.delivered[0].text).toMatch(/^<\?xml[^]*<vin>TESTVIN0000000001<\/vin>/);
    expect(await read(id)).toMatchObject({
      adfStatus: "SENT", adfSentAt: expect.any(Date), adfEmailId: `id-lead/${id}/adf`, attempts: 1, lastError: null, nextAttemptAt: null, adfText: null,
      replyText: null, replySentAt: null, alertSentAt: null,
    });
    expect(warn).not.toHaveBeenCalled();
    expect(error).not.toHaveBeenCalled();
  });

  test("processLead twice sends one email", async () => {
    const { id } = await newLead();
    await processLead(id);
    await processLead(id);
    expect(provider.requests).toHaveLength(1);
  });

  test("an unknown lead is ignored", async () => {
    await expect(processLead("nope")).resolves.toBeUndefined();
    expect(provider.requests).toEqual([]);
  });

  test("the car of a credit application is in the ADF", async () => {
    const car = await addCar();
    const { id } = await newLead({ type: "FINANCE", vehicleId: car.id });
    await processLead(id);
    expect(provider.step("adf").text).toContain("<vin>TESTVIN0000000001</vin>");
  });

  test("a lead from before, of which only the reply and the alert are open, is finished without an email", async () => {
    const { id } = await newLead({ adfStatus: "SENT", attempts: 1 });
    await processLead(id);
    expect(provider.requests).toEqual([]);
    expect(await read(id)).toMatchObject({ nextAttemptAt: null, lastError: null });
  });
});

describe("more than one run on a lead", () => {
  test("of runs started together only one takes the lead", async () => {
    const { id } = await newLead();
    await Promise.all(Array.from({ length: 6 }, () => processLead(id)));
    expect(provider.requests.map(stepOf)).toEqual(["adf"]);
    expect((await read(id)).attempts).toBe(1);
  });

  test("the cron leaves a lead alone while the first run works on it", async () => {
    let answer = () => {};
    provider.before = () => new Promise<void>((resolve) => (answer = resolve));
    const { id } = await newLead({ createdAt: new Date(Date.now() - 50_000) });
    const run = processLead(id);
    await until(() => provider.requests.length);
    await retryDueLeads();
    expect(provider.requests).toHaveLength(1);
    expect((await read(id)).attempts).toBe(1);
    answer();
    await run;
    expect(provider.steps).toEqual(["adf"]);
  });

  test("a run that lost its lease changes nothing that the other one noted", async () => {
    let fail = () => {};
    provider.before = () => new Promise<void>((_resolve, reject) => (fail = () => reject(new EmailFailure("resend_422"))));
    const { id } = await newLead();
    const first = processLead(id);
    await until(() => provider.requests.length);
    await makeDue(id);
    provider.before = () => {};
    await processLead(id);
    fail();
    await first;
    expect(provider.steps).toEqual(["adf"]);
    expect(await read(id)).toMatchObject({ adfStatus: "SENT", attempts: 2, nextAttemptAt: null, lastError: null });
  });

  test.each(["before", "after"] as const)("a crash right %s the provider took it delivers it once, word for word", async (moment) => {
    vi.useFakeTimers({ toFake: [...FAKED] }); // the first run never gets past its send
    const car = await addCar();
    const { id } = await newLead({ type: "VEHICLE", vehicleId: car.id });
    provider[moment] = hang;
    void processLead(id);
    await until(() => (moment === "before" ? provider.requests : provider.delivered).length);

    await processLead(id); // the lease still holds
    expect(provider.requests).toHaveLength(1);

    // Meanwhile the feed changes the car, which must not change an email that may be out already.
    await prisma.vehicle.update({ where: { id: car.id }, data: { trim: "Touring" } });
    vi.setSystemTime(Date.now() + LEASE_MS);
    provider[moment] = () => {};
    await processLead(id);
    expect(provider.steps).toEqual(["adf"]);
    expect(provider.requests[1]).toEqual(provider.requests[0]);
    expect(await read(id)).toMatchObject({ adfStatus: "SENT", nextAttemptAt: null, lastError: null, attempts: 2 });
  });

  test("a hung email provider ends the run after 8 seconds, within the lease", async () => {
    vi.useFakeTimers({ toFake: [...FAKED] });
    provider.before = hang;
    const { id } = await newLead({ createdAt: new Date() });
    const started = Date.now();
    const run = processLead(id);
    await until(() => provider.requests.length);
    await vi.advanceTimersByTimeAsync(EMAIL_TIMEOUT_MS);
    await run;
    expect(Date.now() - started).toBe(8_000);
    expect(LEASE_MS).toBeGreaterThan(60_000);
    expect(await read(id)).toMatchObject({ adfStatus: "PENDING", lastError: "adf:timeout" });
  });
});

describe("an email that fails", () => {
  test("is sent by a later run", async () => {
    provider.before = refuse("adf", () => new EmailFailure("resend_500", { retryNow: true, mayHaveGone: true }));
    const { id } = await newLead();
    await processLead(id);
    expect(provider.steps).toEqual([]);
    expect(await read(id)).toMatchObject({ adfStatus: "PENDING", lastError: "adf:resend_500" });

    provider.before = () => {};
    await makeDue(id);
    await processLead(id);
    expect(provider.steps).toEqual(["adf"]);
    expect(await read(id)).toMatchObject({ adfStatus: "SENT", attempts: 2, lastError: null, nextAttemptAt: null });
  });

  test("is written anew if it certainly never went out, so it tells what is true by then", async () => {
    const car = await addCar();
    provider.before = refuse("adf", () => new EmailFailure("resend_422"));
    const { id } = await newLead({ type: "VEHICLE", vehicleId: car.id });
    await processLead(id);
    expect((await read(id)).adfText).toBeNull();
    await prisma.vehicle.update({ where: { id: car.id }, data: { status: "SOLD", soldAt: new Date() } });
    provider.before = () => {};
    await makeDue(id);
    await processLead(id);
    expect(provider.step("adf").text).toContain("This car is marked as sold.");
  });

  test("keeps its text if attempt 1 is unclear and attempt 2 refused, although the feed has changed the car since", async () => {
    const car = await addCar();
    provider.after = refuse("adf", () => new EmailFailure("timeout", { mayHaveGone: true })); // accepted, but the answer is lost
    const { id } = await newLead({ type: "VEHICLE", vehicleId: car.id });
    await processLead(id);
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
    expect(provider.steps).toEqual(["adf"]);
    expect(await read(id)).toMatchObject({ adfStatus: "SENT", lastError: null, adfText: null });
  });

  test("a placeholder address sends nothing", async () => {
    config.dealer.dealercenter.leadEmail = PLACEHOLDER;
    const { id } = await newLead();
    await processLead(id);
    expect(provider.requests).toEqual([]);
    expect((await read(id)).lastError).toBe("adf:placeholder_address");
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
    const { id } = await newLead({ type: "TRADE", tradeInfo: FOCUS });
    await processLead(id);
    expect((await read(id)).lastError).toBe("adf:transport_error");
    const logged = JSON.stringify([...warn.mock.calls, ...error.mock.calls]);
    expect(logged).toContain("adf:transport_error");
    expect(logged).not.toMatch(/testy|McSample|555|Saturday|1FADP/i);
  });

  test("no email ever holds what a finance applicant wrote", async () => {
    const { id } = await newLead({ type: "FINANCE", message: "SSN 123-45-6789 DOB 01/02/1980 income 5200" });
    await processLead(id);
    expect(provider.steps).toEqual(["adf"]);
    expect(JSON.stringify(provider.delivered)).not.toMatch(/6789|1980|5200/);
    expect(provider.step("adf").text).toContain("Credit application received");
    expect(provider.step("adf").text).toContain(`https://app.platform.example.com/portal/leads/${id}`);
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
      await processLead(id);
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
      await processLead(id);
    }
    expect(await read(id)).toMatchObject({
      adfStatus: "FAILED", attempts: 6, lastError: "adf:resend_422", nextAttemptAt: null, adfFailedAt: expect.any(Date), adfSentAt: null,
    });
    expect(error.mock.calls).toEqual([["Lead given up after the last attempt", { lead: id, unsent: ["adf"] }]]);
    await makeDue(id);
    await processLead(id);
    expect(provider.requests).toHaveLength(6);
  });
});

test("a lead that is given up says whether its email certainly never went out, and keeps no copy of it", async () => {
  const outcomeOf = async (adf: () => Error, extra: object = {}) => {
    provider.before = refuse("adf", adf);
    const { id } = await newLead({ attempts: 5, ...extra });
    await processLead(id);
    const { adfStatus, adfText, adfUnclear } = await read(id);
    expect([adfStatus, adfText]).toEqual(["FAILED", null]);
    return adfUnclear;
  };
  const refused = () => new EmailFailure("resend_422");
  expect(await outcomeOf(refused)).toBe(false);
  expect(await outcomeOf(() => new EmailFailure("network", { mayHaveGone: true }))).toBe(true);
  // Refused this time, but an earlier attempt may have arrived.
  expect(await outcomeOf(refused, { adfText: "x" })).toBe(true);
});

describe("retryDueLeads", () => {
  const old = (minutes: number, extra: Partial<Prisma.LeadUncheckedCreateInput> = {}) => {
    const at = new Date(Date.now() - minutes * MINUTE);
    return newLead({ createdAt: at, nextAttemptAt: at, ...extra });
  };

  test("takes due leads, oldest due first and a bounded number at a time", async () => {
    const ids: string[] = [];
    for (let i = 0; i < LEADS_PER_RUN + 1; i++) ids.unshift((await old(i + 2)).id);
    expect(await retryDueLeads()).toBe(LEADS_PER_RUN);
    expect(provider.delivered.map((m) => m.idempotencyKey.split("/")[1])).toEqual(ids.slice(0, LEADS_PER_RUN));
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
    expect(await read(good.id)).toMatchObject({ adfStatus: "SENT" });
    expect((await read(bad.id)).lastError).toBe("run:unknown_dealer");
  });

  test.each([["x", true], [null, false]])("a lead whose last attempt died is closed as FAILED; with the text %s it may have arrived: %s", async (adfText, adfUnclear) => {
    const { id } = await old(90, { attempts: 6, adfText });
    expect(await retryDueLeads()).toBe(0);
    expect(await read(id)).toMatchObject({
      adfStatus: "FAILED", adfUnclear, lastError: "run:interrupted", nextAttemptAt: null, adfFailedAt: expect.any(Date), adfText: null,
    });
    expect(provider.requests).toEqual([]);
    expect(error).toHaveBeenCalledWith("Leads given up after a dead last attempt", { count: 1 });
  });
});
