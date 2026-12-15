import { randomUUID } from "node:crypto";
import { beforeEach, describe, expect, test, vi } from "vitest";
import { prisma } from "@/db/client";
import { Prisma } from "@/generated/prisma/client";
import { resetDb } from "./helpers/db";

const { after, processLead, request } = vi.hoisted(() => ({
  after: vi.fn<(task: () => unknown) => void>(),
  processLead: vi.fn(async () => {}),
  request: { dealerSlug: "aamotorpdx" },
}));
vi.mock("next/server", async (original) => ({ ...(await original<object>()), after }));
vi.mock("next/headers", () => ({ headers: async () => new Headers({ "x-dealer-slug": request.dealerSlug }) }));
vi.mock("@/leads/process", () => ({ processLead }));

const { submitLead, submitLeadForm } = await import("@/leads/submit");
const { MAX_LEADS_PER_HOUR } = await import("@/leads/schema");
const { START } = await import("@/leads/form");
type LeadInput = import("@/leads/schema").LeadInput;

const DEALER = "aamotorpdx";
const PHONE = "(503) 386-2867";
const HOUR = 60 * 60 * 1000;
const trade = { year: "2015", make: "Subaru", model: "Outback", mileage: "98,400" };

function lead(extra: Record<string, unknown> = {}): LeadInput {
  return {
    type: "CONTACT",
    idempotencyKey: randomUUID(),
    firstName: "Testy",
    lastName: "McSample",
    email: "testy@example.com",
    smsConsent: false,
    ...extra,
  } as LeadInput;
}

function row(extra: Partial<Prisma.LeadUncheckedCreateInput> = {}) {
  return prisma.lead.create({
    data: {
      dealerSlug: DEALER,
      type: "CONTACT",
      idempotencyKey: randomUUID(),
      firstName: "Testy",
      lastName: "McSample",
      email: "testy@example.com",
      ...extra,
    },
  });
}

const addVehicle = (dealerSlug: string) =>
  prisma.vehicle.create({
    data: {
      dealerSlug,
      vin: "TESTVIN0000000001",
      stockNumber: "S1",
      year: 2020,
      make: "Honda",
      model: "Civic",
      price: 10000,
      mileage: 50000,
      bodyType: "CAR",
    },
  });

/** Submits, expects success, and returns the stored row. */
async function store(input: LeadInput) {
  const result = await submitLead(input);
  if (!result.ok) throw new Error(`refused: ${JSON.stringify(result.errors)}`);
  return prisma.lead.findUniqueOrThrow({ where: { id: result.leadId } });
}

async function errorsOf(input: unknown) {
  const result = await submitLead(input as LeadInput);
  return result.ok ? {} : result.errors;
}

beforeEach(async () => {
  await resetDb();
  after.mockReset();
  processLead.mockClear();
  request.dealerSlug = DEALER;
});

describe("submitLead stores a lead", () => {
  test("new lead starts with all steps PENDING", async () => {
    expect(await store(lead())).toMatchObject({
      dealerSlug: DEALER,
      type: "CONTACT",
      replyStatus: "PENDING",
      adfStatus: "PENDING",
      dealerAlertStatus: "PENDING",
      attempts: 0,
    });
  });

  test("processing is scheduled for after the response, once, with the lead's id", async () => {
    const { id } = await store(lead());
    expect(after).toHaveBeenCalledTimes(1);
    expect(processLead).not.toHaveBeenCalled();
    await after.mock.calls[0][0]();
    expect(processLead).toHaveBeenCalledExactlyOnceWith(id);
  });

  test("the dealer comes from the request, not from the input", async () => {
    expect((await store(lead({ dealerSlug: "other" }))).dealerSlug).toBe(DEALER);
  });

  test("text is trimmed, blank optional fields are null and the email is lowercase", async () => {
    const stored = await store(
      lead({ firstName: "  Testy ", email: " Testy@Example.COM ", phone: "  ", message: " one\r\ntwo \n" }),
    );
    expect(stored).toMatchObject({ firstName: "Testy", email: "testy@example.com", phone: null, message: "one\ntwo" });
  });

  test("a trade keeps its car details", async () => {
    const stored = await store(lead({ type: "TRADE", trade: { ...trade, vin: " 4s4brcac0f3000001 " } }));
    expect(stored.tradeInfo).toEqual({
      year: 2015,
      make: "Subaru",
      model: "Outback",
      mileage: 98400,
      vin: "4S4BRCAC0F3000001",
    });
  });

  test("car details on a contact lead are ignored", async () => {
    expect((await store(lead({ trade }))).tradeInfo).toBeNull();
  });
});

describe("vehicle", () => {
  test("a vehicle lead is linked to this dealer's car", async () => {
    const car = await addVehicle(DEALER);
    expect((await store(lead({ type: "VEHICLE", vehicleId: car.id }))).vehicleId).toBe(car.id);
  });

  test("vehicleId from another dealer is dropped", async () => {
    const theirs = await addVehicle("other");
    expect((await store(lead({ type: "VEHICLE", vehicleId: theirs.id }))).vehicleId).toBeNull();
  });

  test("an unknown or malformed vehicleId is dropped", async () => {
    expect((await store(lead({ type: "VEHICLE", vehicleId: "nope" }))).vehicleId).toBeNull();
    expect((await store(lead({ type: "VEHICLE", vehicleId: { not: "" } }))).vehicleId).toBeNull();
  });
});

describe("text consent", () => {
  test.each([
    [true, "503-555-0100", true],
    [true, "", false],
    [true, undefined, false],
    [false, "503-555-0100", false],
  ])("ticked %s with phone %j is stored as %s", async (smsConsent, phone, stored) => {
    expect((await store(lead({ smsConsent, phone }))).smsConsent).toBe(stored);
  });
});

describe("validation", () => {
  test("rejects lead without email", async () => {
    expect(await errorsOf(lead({ email: undefined }))).toEqual({ email: "Enter your email" });
    expect(await errorsOf(lead({ email: "  " }))).toEqual({ email: "Enter your email" });
    expect(await prisma.lead.count()).toBe(0);
    expect(after).not.toHaveBeenCalled();
  });

  test.each([
    ["firstName", ""],
    ["firstName", "x".repeat(61)],
    ["lastName", " "],
    ["email", "testy@example"],
    ["email", `${"x".repeat(250)}@example.com`],
    ["phone", "555-0100"],
    ["phone", "call me maybe"],
    ["message", "x".repeat(2001)],
    ["message", "nul \u0000 byte"],
    ["idempotencyKey", "not-a-uuid"],
    ["type", "FINANCE"],
  ])("rejects %s = %j", async (field, value) => {
    expect(Object.keys(await errorsOf(lead({ [field]: value })))).toEqual([field]);
  });

  test.each(["firstName", "lastName", "email", "phone"])("rejects a line break in %s", async (field) => {
    for (const value of ["503-555-0100\r\nBcc: victim@example.com", "Testy\n", "a\u2028b"]) {
      expect(Object.keys(await errorsOf(lead({ [field]: value })))).toEqual([field]);
    }
  });

  test.each([
    ["year", ""],
    ["year", "1899"],
    ["year", String(new Date().getFullYear() + 2)],
    ["make", ""],
    ["model", "Out\nback"],
    ["mileage", ""],
    ["mileage", "-5"],
    ["mileage", "1000001"],
    ["vin", "TOOSHORT"],
  ])("rejects trade %s = %j", async (field, value) => {
    expect(Object.keys(await errorsOf(lead({ type: "TRADE", trade: { ...trade, [field]: value } })))).toEqual([
      `trade.${field}`,
    ]);
  });

  test("a trade without car details is refused", async () => {
    expect(await errorsOf(lead({ type: "TRADE" }))).not.toEqual({});
  });

  test("input that is not a lead at all is refused", async () => {
    for (const input of [null, undefined, "x", [], {}]) expect(await errorsOf(input)).not.toEqual({});
  });
});

describe("idempotency", () => {
  test("same idempotency key creates one lead", async () => {
    const input = lead();
    const first = await submitLead(input);
    const second = await submitLead({ ...input, idempotencyKey: input.idempotencyKey.toUpperCase() });
    expect(first.ok).toBe(true);
    expect(second).toEqual(first);
    expect(await prisma.lead.count()).toBe(1);
    expect(after).toHaveBeenCalledTimes(1);
  });

  test("simultaneous submits with one key create one lead", async () => {
    const input = lead();
    // Different emails as well, so nothing but the unique key can hold them back.
    const results = await Promise.all(
      Array.from({ length: 6 }, (_, i) => submitLead({ ...input, email: `testy${i % 3}@example.com` })),
    );
    expect(results[0].ok).toBe(true);
    for (const result of results) expect(result).toEqual(results[0]);
    expect(await prisma.lead.count()).toBe(1);
    expect(after).toHaveBeenCalledTimes(1);
  });

  test("a key that loses the race to the unique constraint returns the winner", async () => {
    const winner = await row();
    const conflict = new Prisma.PrismaClientKnownRequestError("", { code: "P2002", clientVersion: "" });
    const transaction = vi.spyOn(prisma, "$transaction").mockRejectedValueOnce(conflict);
    const result = await submitLead(lead({ idempotencyKey: winner.idempotencyKey, email: "late@example.com" }));
    transaction.mockRestore();
    expect(result).toEqual({ ok: true, leadId: winner.id });
    expect(after).not.toHaveBeenCalled();
  });

  test("a key used on another dealer looks exactly like a malformed one", async () => {
    const theirs = await row({ dealerSlug: "other" });
    const result = await submitLead(lead({ idempotencyKey: theirs.idempotencyKey }));
    expect(result).toEqual(await submitLead(lead({ idempotencyKey: "nope" })));
    expect(result.ok).toBe(false);
    expect(await prisma.lead.count()).toBe(1);
    expect(after).not.toHaveBeenCalled();
  });
});

describe("honeypot", () => {
  test("honeypot filled → ok true, no lead stored", async () => {
    expect(await submitLead(lead({ website: "https://spam.example.com" }))).toMatchObject({ ok: true });
    expect(await submitLead(lead({ website: "x", email: "" }))).toMatchObject({ ok: true });
    expect(await prisma.lead.count()).toBe(0);
    expect(after).not.toHaveBeenCalled();
  });

  test("left empty, the lead is stored", async () => {
    await store(lead({ website: "" }));
  });
});

describe("hourly limit per email address", () => {
  const fill = (count: number, extra: Partial<Prisma.LeadUncheckedCreateInput> = {}) =>
    Promise.all(Array.from({ length: count }, () => row(extra)));

  test("the lead over the limit gets a friendly message with the dealer's phone", async () => {
    await fill(MAX_LEADS_PER_HOUR - 1);
    const last = lead({ email: "TESTY@example.com" });
    await store(last);
    const errors = await errorsOf(lead());
    expect(Object.keys(errors)).toEqual(["form"]);
    expect(errors.form).toContain(PHONE);
    expect(await prisma.lead.count()).toBe(MAX_LEADS_PER_HOUR);
    // Sending an accepted lead again is neither refused nor counted.
    expect((await submitLead(last)).ok).toBe(true);
    expect(await prisma.lead.count()).toBe(MAX_LEADS_PER_HOUR);
  });

  test("simultaneous leads cannot slip past the limit", async () => {
    await fill(MAX_LEADS_PER_HOUR - 1);
    const results = await Promise.all([submitLead(lead()), submitLead(lead()), submitLead(lead())]);
    expect(results.filter((r) => r.ok)).toHaveLength(1);
  });

  test("older leads, other dealers' leads and other addresses do not count", async () => {
    await fill(MAX_LEADS_PER_HOUR, { createdAt: new Date(Date.now() - HOUR - 1000) });
    await fill(MAX_LEADS_PER_HOUR, { dealerSlug: "other" });
    await fill(MAX_LEADS_PER_HOUR, { email: "someone.else@example.com" });
    await store(lead());
  });
});

describe("when the database fails", () => {
  test("the visitor is told to try again or call, and no personal details are logged", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    const broken = vi
      .spyOn(prisma, "$transaction")
      .mockRejectedValueOnce(new Error("Invalid invocation: firstName: Testy, email: testy@example.com"));
    const errors = await errorsOf(lead());
    const logged = JSON.stringify(log.mock.calls);
    broken.mockRestore();
    log.mockRestore();
    expect(errors.form).toContain(PHONE);
    expect(logged).toContain("Lead could not be saved");
    expect(logged).not.toMatch(/testy/i);
  });
});

describe("submitLeadForm", () => {
  function form(fields: Record<string, string>) {
    const data = new FormData();
    const { email, firstName, lastName, idempotencyKey } = lead();
    for (const [name, value] of Object.entries({
      type: "CONTACT",
      email,
      firstName,
      lastName,
      idempotencyKey,
      ...fields,
    })) {
      data.set(name, value);
    }
    return data;
  }

  test("stores the lead and confirms with the name and address it will reply to", async () => {
    const state = await submitLeadForm(START, form({ phone: "503-555-0100", smsConsent: "on" }));
    expect(state).toEqual({ status: "sent", firstName: "Testy", email: "testy@example.com" });
    expect(await prisma.lead.findFirst()).toMatchObject({ phone: "503-555-0100", smsConsent: true });
  });

  test("reads the car details of a trade", async () => {
    const state = await submitLeadForm(
      START,
      form({ type: "TRADE", "trade.year": "2015", "trade.make": "Subaru", "trade.model": "Outback", "trade.mileage": "9" }),
    );
    expect(state.status).toBe("sent");
    expect((await prisma.lead.findFirst())?.tradeInfo).toMatchObject({ year: 2015, mileage: 9 });
  });

  test("on an error, returns what was typed and the same key", async () => {
    const data = form({ email: "nope", message: "Hello", smsConsent: "on" });
    expect(await submitLeadForm(START, data)).toEqual({
      status: "invalid",
      errors: { email: expect.any(String) },
      values: expect.objectContaining({ email: "nope", message: "Hello", firstName: "Testy", smsConsent: "on" }),
      idempotencyKey: data.get("idempotencyKey"),
    });
  });

  test("a refused key is replaced, so sending again works", async () => {
    const state = await submitLeadForm(START, form({ idempotencyKey: "nope" }));
    if (state.status !== "invalid") throw new Error("expected an error");
    expect(state.errors.form).toBeTruthy();
    expect((await submitLeadForm(state, form({ idempotencyKey: state.idempotencyKey }))).status).toBe("sent");
  });

  test("a filled honeypot looks like success", async () => {
    expect((await submitLeadForm(START, form({ website: "x" }))).status).toBe("sent");
    expect(await prisma.lead.count()).toBe(0);
  });
});
