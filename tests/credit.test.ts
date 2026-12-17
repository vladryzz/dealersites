import { createHash, randomUUID } from "node:crypto";
import { readdir, readFile, rm } from "node:fs/promises";
import path from "node:path";
import { inspect } from "node:util";
import pg from "pg";
import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { prisma } from "@/db/client";
import { Prisma } from "@/generated/prisma/client";
import { setEmailTransport } from "@/leads/email";
import { resetDb } from "./helpers/db";
import { application as sample, leaks, SCAN_MARK, scans, SENSITIVE, SPECIMEN_SSN, TEST_KEY } from "./helpers/credit";
import { FakeProvider } from "./helpers/email";

const { after, request, bucket } = vi.hoisted(() => ({
  after: vi.fn<(task: () => unknown) => void>(),
  request: { dealerSlug: "aamotorpdx" },
  bucket: { objects: new Map<string, string>(), put: vi.fn(), remove: vi.fn() },
}));
vi.mock("next/server", async (original) => ({ ...(await original<object>()), after }));
vi.mock("next/headers", () => ({ headers: async () => new Headers({ "x-dealer-slug": request.dealerSlug }) }));
vi.mock("@/storage/bucket", () => ({
  putObjectText: async (key: string, text: string) => {
    await bucket.put(key);
    bucket.objects.set(key, text);
  },
  getObjectText: async (key: string) => bucket.objects.get(key)!,
  deleteObject: async (key: string) => {
    await bucket.remove(key);
    bucket.objects.delete(key);
  },
}));

const { decryptPII, encryptPII, isPiiKeyReady, keyedHash } = await import("@/credit/crypto");
const { dealerToday, parseStep } = await import("@/credit/schema");
const { MAX_SCAN_BYTES } = await import("@/credit/scan");
const { deleteIdScan, readIdScan, storeIdScan } = await import("@/credit/storage");
const { submitCreditApp } = await import("@/credit/submit");
const { formToken } = await import("@/leads/bot-check");
const { processLead } = await import("@/leads/process");
const { GET: purge } = await import("@/app/api/cron/purge-pii/route");
type CreditAppDetails = import("@/credit/schema").CreditAppDetails;
type CreditAppInput = import("@/credit/schema").CreditAppInput;

/** The invented application, from a form that was opened a minute ago. */
const application = (extra: Parameters<typeof sample>[0] = {}) =>
  sample({ formToken: formToken("aamotorpdx", Date.now() - 60_000), ...extra });

const PHONE = "(503) 386-2867";
const DAY = 24 * 60 * 60 * 1000;
const HOUR = 60 * 60 * 1000;

/** Every row of every table, as text. */
async function dumpDatabase(): Promise<string> {
  const client = new pg.Client({ connectionString: process.env.DATABASE_URL });
  await client.connect();
  try {
    const { rows: tables } = await client.query(`SELECT tablename FROM pg_tables WHERE schemaname = 'public'`);
    let dump = "";
    for (const { tablename } of tables) {
      const { rows } = await client.query(`SELECT row_to_json(t)::text AS row FROM "${tablename}" t`);
      dump += rows.map(({ row }) => `${tablename} ${row}\n`).join("");
    }
    return dump;
  } finally {
    await client.end();
  }
}

/** Everything written to the console or the process output while `run` runs. */
async function outputOf(run: () => Promise<unknown>): Promise<string> {
  const spies = [
    ...(["log", "info", "warn", "error", "debug"] as const).map((name) => vi.spyOn(console, name).mockImplementation(() => {})),
    vi.spyOn(process.stdout, "write").mockImplementation(() => true),
    vi.spyOn(process.stderr, "write").mockImplementation(() => true),
  ];
  try {
    await run();
    return spies.flatMap((spy) => spy.mock.calls.flat().map((part) => inspect(part, { depth: null, maxStringLength: null }))).join("\n");
  } finally {
    for (const spy of spies) spy.mockRestore();
  }
}

async function submitted(input: CreditAppInput) {
  const result = await submitCreditApp(input);
  if (!result.ok) throw new Error(`refused: ${JSON.stringify(result.errors)}`);
  return prisma.lead.findUniqueOrThrow({ where: { id: result.leadId }, include: { creditApp: true } });
}
async function errorsOf(input: unknown) {
  const result = await submitCreditApp(input as CreditAppInput);
  return result.ok ? {} : result.errors;
}
const ownerOf = (lead: Awaited<ReturnType<typeof submitted>>) => ({ dealerSlug: lead.dealerSlug, creditAppId: lead.creditApp!.id });
const details = (lead: Awaited<ReturnType<typeof submitted>>) =>
  decryptPII<CreditAppDetails>(lead.creditApp!.encrypted, { kind: "credit-app", ...ownerOf(lead) });

beforeEach(async () => {
  await resetDb();
  vi.stubEnv("PII_ENCRYPTION_KEY", TEST_KEY);
  vi.stubEnv("PII_ENCRYPTION_KEY_OLD", "");
  vi.stubEnv("ID_SCAN_STORAGE", "");
  request.dealerSlug = "aamotorpdx";
  after.mockReset();
  bucket.objects.clear();
  bucket.put.mockReset();
  bucket.remove.mockReset();
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
});

describe("encryption", () => {
  const CONTEXT = { kind: "credit-app", dealerSlug: "aamotorpdx", creditAppId: "app-1" } as const;

  test("encrypt/decrypt round-trips; ciphertext lacks plaintext", () => {
    const value = { ssn: SPECIMEN_SSN, name: "Zoë", nested: [1, null] };
    const payload = encryptPII(value, CONTEXT);
    expect(decryptPII(payload, CONTEXT)).toEqual(value);
    expect(payload).toMatch(/^[0-9a-f]{8}:[A-Za-z0-9+/]+=*$/);
    const [, text] = payload.split(":");
    expect(text + Buffer.from(text, "base64").toString("latin1")).not.toContain("219");
    expect(encryptPII(value, CONTEXT)).not.toBe(payload); // a new IV each time
    // base64(iv | tag | ciphertext)
    expect(Buffer.from(text, "base64")).toHaveLength(12 + 16 + Buffer.byteLength(JSON.stringify(value)));
  });

  test("tampered payload throws", () => {
    const [id, text] = encryptPII({ ssn: SPECIMEN_SSN }, CONTEXT).split(":");
    const bytes = Buffer.from(text, "base64");
    for (const position of [0, 12, 28, bytes.length - 1]) {
      const changed = Buffer.from(bytes);
      changed[position] ^= 1;
      for (const payload of [changed.toString("base64"), `${id}:${changed.toString("base64")}`]) {
        expect(() => decryptPII(payload, CONTEXT)).toThrow("Could not decrypt");
      }
    }
    for (const bad of ["", "AAAA", `${id}:`, `${id}:AAAA`, `00000000:${text}`, bytes.subarray(0, 20).toString("base64")]) {
      expect(() => decryptPII(bad, CONTEXT)).toThrow("Could not decrypt");
    }
  });

  describe("after the key was changed", () => {
    const NEW_KEY = Buffer.alloc(32, 7).toString("base64");

    test("what the old key encrypted opens while that one is in PII_ENCRYPTION_KEY_OLD, with and without a key id", () => {
      const payload = encryptPII({ a: 1 }, CONTEXT);
      const withoutId = payload.split(":")[1];
      expect(decryptPII(withoutId, CONTEXT)).toEqual({ a: 1 });
      vi.stubEnv("PII_ENCRYPTION_KEY", NEW_KEY);
      expect(() => decryptPII(payload, CONTEXT)).toThrow(expect.objectContaining({ code: "unknown_key" }));
      expect(() => decryptPII(withoutId, CONTEXT)).toThrow("Could not decrypt");
      vi.stubEnv("PII_ENCRYPTION_KEY_OLD", `nonsense, ${TEST_KEY}`);
      for (const old of [payload, withoutId]) {
        expect(decryptPII(old, CONTEXT)).toEqual({ a: 1 });
        expect(() => decryptPII(old, { ...CONTEXT, dealerSlug: "other" })).toThrow("Could not decrypt");
      }
    });

    test("only the new key encrypts", () => {
      const old = encryptPII({ a: 1 }, CONTEXT);
      vi.stubEnv("PII_ENCRYPTION_KEY", NEW_KEY);
      vi.stubEnv("PII_ENCRYPTION_KEY_OLD", TEST_KEY);
      const payload = encryptPII({ a: 1 }, CONTEXT);
      expect(payload.slice(0, 8)).not.toBe(old.slice(0, 8));
      vi.stubEnv("PII_ENCRYPTION_KEY_OLD", "");
      expect(decryptPII(payload, CONTEXT)).toEqual({ a: 1 });
    });

    test("an old key alone is not enough to take applications", () => {
      vi.stubEnv("PII_ENCRYPTION_KEY", "");
      vi.stubEnv("PII_ENCRYPTION_KEY_OLD", TEST_KEY);
      expect(isPiiKeyReady()).toBe(false);
      expect(() => encryptPII({}, CONTEXT)).toThrow("PII_ENCRYPTION_KEY");
    });
  });

  test("the development key opens nothing but a login's app, and never in production", () => {
    vi.stubEnv("PII_ENCRYPTION_KEY", "");
    const totp = { kind: "totp", userId: "u1" } as const;
    const payload = encryptPII("x", totp);
    expect(decryptPII(payload, totp)).toBe("x");
    expect(() => encryptPII("x", CONTEXT)).toThrow("PII_ENCRYPTION_KEY");
    vi.stubEnv("NODE_ENV", "production");
    expect(() => encryptPII("x", totp)).toThrow("PII_ENCRYPTION_KEY");
    expect(() => decryptPII(payload, totp)).toThrow();
    vi.stubEnv("PII_ENCRYPTION_KEY", TEST_KEY);
    expect(() => decryptPII(payload, totp)).toThrow("Could not decrypt");
  });

  test("a payload opens only as what it was made for", () => {
    const payload = encryptPII({ a: 1 }, CONTEXT);
    for (const other of [{ kind: "id-scan" }, { dealerSlug: "other" }, { creditAppId: "app-2" }, { dealerSlug: "aamotorpdxapp", creditAppId: "-1" }] as const) {
      expect(() => decryptPII(payload, { ...CONTEXT, ...other })).toThrow("Could not decrypt");
    }
  });

  test("another key cannot decrypt", () => {
    const payload = encryptPII({ a: 1 }, CONTEXT);
    vi.stubEnv("PII_ENCRYPTION_KEY", Buffer.alloc(32, 7).toString("base64"));
    expect(() => decryptPII(payload, CONTEXT)).toThrow("Could not decrypt");
  });

  test.each([
    ["missing", ""],
    ["too short", Buffer.alloc(16, 1).toString("base64")],
    ["too long", Buffer.alloc(33, 1).toString("base64")],
    ["hex", "ab".repeat(32)],
    ["plain words", "correct horse battery staple"],
    ["without its padding", TEST_KEY.replace("=", "")],
    ["with a line break", `${TEST_KEY}\n`],
    ["with stray bits", `${TEST_KEY.slice(0, 42)}B=`],
  ])("a key that is %s is refused, and not quoted", (_, key) => {
    vi.stubEnv("PII_ENCRYPTION_KEY", key);
    expect(isPiiKeyReady()).toBe(false);
    for (const use of [() => encryptPII({}, CONTEXT), () => keyedHash("x"), () => decryptPII("x", CONTEXT)]) {
      expect(use).toThrow(/PII_ENCRYPTION_KEY|Could not decrypt/);
      if (key) expect(use).not.toThrow(key);
    }
  });

  test("the keyed hash depends on the key and is not a plain hash", () => {
    const hash = keyedHash("x");
    expect(keyedHash("x")).toBe(hash);
    expect(hash).not.toBe(createHash("sha256").update("x").digest("hex"));
    vi.stubEnv("PII_ENCRYPTION_KEY", Buffer.alloc(32, 7).toString("base64"));
    expect(keyedHash("x")).not.toBe(hash);
  });
});

describe("validation", () => {
  const rules = { today: "2026-12-15", authorization: "I agree" };
  const problems = (step: Parameters<typeof parseStep>[0], extra: Partial<Record<keyof CreditAppInput, unknown>>, today = rules.today) =>
    parseStep(step, application(extra), { ...rules, today }).errors;

  test("rejects invalid ssn format and under-18 dob", async () => {
    expect(Object.keys(await errorsOf(application({ ssn: "12-345-6789", dob: "01/01/2020" }))).sort()).toEqual(["dob", "ssn"]);
    expect(await prisma.lead.count()).toBe(0);
    expect(after).not.toHaveBeenCalled();
  });

  test.each(["", "219-09-999", "219-09-99999", "abc-de-fghi", "000-12-3456", "666-12-3456", "900-12-3456", "999-12-3456", "219-00-9999", "219-09-0000", "219.09.9999x"])(
    "rejects the Social Security number %j",
    (ssn) => expect(Object.keys(problems("credit", { ssn }))).toEqual(["ssn"]),
  );
  test.each(["219-09-9999", "219099999", "219 09 9999", " 078-05-1120 "])("accepts %j", (ssn) => {
    expect(problems("credit", { ssn })).toEqual({});
  });

  test.each([
    ["12/15/2008", true], // 18 today
    ["12/16/2008", false], // 18 tomorrow
    ["2/29/1984", true],
    ["02/29/1985", false], // no such day
    ["13/01/1980", false],
    ["04/31/1980", false],
    ["00/10/1980", false],
    ["1/2/80", false],
    ["07231984", true],
    ["1984-07-23", true],
    ["7-23-1984", true],
    ["12/16/1905", true], // 120
    ["12/15/1905", false], // 121 today
    ["01/01/2030", false],
    ["July 23, 1984", false],
    ["", false],
  ])("date of birth %j is accepted: %s", (dob, ok) => {
    expect(Object.keys(problems("you", { dob }))).toEqual(ok ? [] : ["dob"]);
  });

  test("a birthday on February 29 counts from March 1", () => {
    expect(Object.keys(problems("you", { dob: "02/29/2008" }, "2026-02-28"))).toEqual(["dob"]);
    expect(problems("you", { dob: "02/29/2008" }, "2026-03-01")).toEqual({});
  });

  test("the date is the dealer's, not the server's", () => {
    const evening = new Date("2026-12-16T05:00:00Z"); // still 9 PM on the 15th in Portland
    expect(dealerToday("America/Los_Angeles", evening)).toBe("2026-12-15");
    expect(dealerToday("Asia/Tokyo", evening)).toBe("2026-12-16");
  });

  test("requires authorization checkbox", async () => {
    for (const authorization of [undefined, "", true]) {
      expect(Object.keys(await errorsOf(application({ authorization })))).toEqual(["authorization"]);
    }
    expect(await prisma.lead.count()).toBe(0);
  });

  test("an agreement to another wording is refused", async () => {
    expect(Object.keys(await errorsOf(application({ authorization: "I authorize nothing" })))).toEqual(["authorization"]);
  });

  test.each([
    ["$4,000", 4000], ["4000", 4000], ["$ 4,000.50", 4000.5], ["0", 0], ["1,234,567", null], ["4k", null], ["-5", null],
    ["4,00", null], ["4.000", null], ["", null], ["1e5", null],
  ])("the amount %j is read as %s", (amount, expected) => {
    const result = parseStep("work", application({ monthlyIncome: amount }), rules);
    if (expected === null) expect(Object.keys(result.errors)).toEqual(["monthlyIncome"]);
    else expect(result.data).toMatchObject({ monthlyIncome: expected });
  });

  test("every required field is asked for at once", async () => {
    expect(Object.keys(await errorsOf({ idempotencyKey: randomUUID(), noLicense: false })).sort()).toEqual(
      ["authorization", "city", "dob", "downPayment", "email", "firstName", "housing", "lastName", "monthlyIncome", "ssn", "state", "street", "timeAtAddress", "workStatus", "zip"],
    );
    for (const input of [null, undefined, "x", [], {}]) expect(await errorsOf(input)).not.toEqual({});
  });

  test("phone, license and trade-in are optional; a trade-in needs its four details", async () => {
    const lead = await submitted(application({ phone: " ", licenseState: "", licenseNumber: "", licenseExpires: " ", employer: "", trade: undefined }));
    expect(lead.phone).toBeNull();
    expect(details(lead)).not.toHaveProperty("trade");
    expect(Object.keys(await errorsOf(application({ trade: { year: "2015", make: "", model: "", mileage: "" } })))).toEqual([
      "trade.make", "trade.model", "trade.mileage",
    ]);
  });

  test("time at job is asked only of people with a job, and what doesn't apply is dropped", async () => {
    expect(Object.keys(problems("work", { workStatus: "SELF_EMPLOYED", timeAtJob: "" }))).toEqual(["timeAtJob"]);
    expect(Object.keys(problems("work", { workStatus: "", timeAtJob: "", monthlyIncome: "" })).sort()).toEqual(["monthlyIncome", "workStatus"]);
    const stored = details(await submitted(application({ workStatus: "RETIRED", noLicense: true })));
    for (const key of ["employer", "timeAtJob", "licenseNumber", "licenseState", "licenseExpires"]) expect(stored).not.toHaveProperty(key);
  });

  test.each([
    ["state", "ZZ"], ["zip", "9729"], ["zip", "97299-12"], ["housing", "CASTLE"], ["timeAtAddress", "LONG"], ["workStatus", "BOSS"],
    ["licenseState", "Oregon"], ["licenseNumber", "<b>1</b>"], ["licenseExpires", "02/30/2031"], ["street", "x".repeat(200)], ["city", "a\nb"],
  ])("rejects %s = %j without repeating it", async (field, value) => {
    const errors = await errorsOf(application({ [field]: value }));
    expect(Object.keys(errors)).toEqual([field]);
    expect(JSON.stringify(Object.values(errors))).not.toContain(JSON.stringify(value).slice(1, -1));
  });
});

describe("what is stored", () => {
  test("a FINANCE lead with the contact details in the clear and everything else encrypted", async () => {
    const before = Date.now();
    const lead = await submitted(application());
    expect(lead).toMatchObject({
      dealerSlug: "aamotorpdx", type: "FINANCE", firstName: "Testy", lastName: "McSample", email: "testy@example.com", phone: "503-555-0100",
      message: null, tradeInfo: null, smsConsent: false, vehicleId: null, lastError: null,
    });
    const { authorization, ...rest } = details(lead);
    expect(rest).toEqual({
      dob: "1984-07-23", street: "742 Zephyrquarry Ln", city: "Imaginaryville", state: "OR", zip: "97299", housing: "RENT", timeAtAddress: "2TO5",
      noLicense: false, licenseState: "WA", licenseNumber: "ZQ4471902", licenseExpires: "2031-11-30",
      workStatus: "EMPLOYED", timeAtJob: "GT5", employer: "Fakecorp Widgets", monthlyIncome: 43217, downPayment: 12389, ssn: SPECIMEN_SSN,
      trade: { year: 2015, make: "Subaru", model: "Outbackish", mileage: 98765 },
    });
    expect(authorization.text).toBe(
      "I authorize A&A MOTOR PDX and its lenders to check my credit and verify my employment, and accept the Privacy Policy.",
    );
    expect(Date.parse(authorization.agreedAt)).toBeGreaterThanOrEqual(before);
    const days = (lead.creditApp!.purgeAfter.getTime() - lead.createdAt.getTime()) / DAY;
    expect(days).toBeCloseTo(90, 3);
    expect(lead.creditApp).toMatchObject({ idScanKey: null, purgedAt: null });
  });

  test("submit stores ssn/dob only inside encrypted blob", async () => {
    const lead = await submitted(application({ idScan: scans.jpeg() }));
    const dump = await dumpDatabase();
    // The dump sees what is there, so finding nothing means something.
    expect(dump).toContain("testy@example.com");
    expect(dump).toContain(lead.creditApp!.encrypted);
    expect(leaks(dump)).toEqual([]);
    expect(dump).not.toContain(SCAN_MARK);
    // Each lead column is either known to be harmless or the keyed hash.
    const row = await prisma.lead.findUniqueOrThrow({ where: { id: lead.id } });
    for (const [column, value] of Object.entries(row)) expect(leaks(String(value)), column).toEqual([]);
    expect(row.idempotencyKey).toMatch(/^[0-9a-f-]{36}:[0-9a-f]{64}$/);
  });

  test("the idempotency key is keyed: without the key nobody can test guesses against it", async () => {
    const input = application();
    const first = await submitted(input);
    await resetDb();
    vi.stubEnv("PII_ENCRYPTION_KEY", Buffer.alloc(32, 7).toString("base64"));
    const second = await submitted(input);
    expect(second.idempotencyKey.slice(0, 36)).toBe(first.idempotencyKey.slice(0, 36));
    expect(second.idempotencyKey).not.toBe(first.idempotencyKey);
  });

  test("the reply, ADF and alert hold none of it, and the rows stay clean once they are sent", async () => {
    vi.stubEnv("AI_REPLIES", "off");
    vi.stubEnv("PLATFORM_SENDING_DOMAIN", "platform.example.com");
    vi.stubEnv("EMAIL_TRANSPORT", "file"); // only for PLACEHOLDER_EMAIL; the fake provider takes the emails
    vi.stubEnv("PLACEHOLDER_EMAIL", "dealer@example.com");
    const provider = new FakeProvider();
    setEmailTransport(provider.send);
    try {
      const { id } = await submitted(application({ idScan: scans.jpeg() }));
      expect(after).toHaveBeenCalledTimes(1);
      const output = await outputOf(async () => after.mock.calls[0][0]());
      expect(provider.steps).toEqual(["reply", "adf", "alert"]);
      expect(leaks(JSON.stringify(provider.delivered))).toEqual([]);
      expect(JSON.stringify(provider.delivered)).not.toMatch(/9999|1984|SCANMARK/);
      expect(provider.step("adf").text).toContain("Credit application received");
      expect(leaks(output)).toEqual([]);
      expect(leaks(await dumpDatabase())).toEqual([]);
      expect(await prisma.lead.findUnique({ where: { id } })).toMatchObject({ replyStatus: "SENT", adfStatus: "SENT", dealerAlertStatus: "SENT" });
    } finally {
      setEmailTransport(null);
    }
  });

  test("the answer holds only the lead's id, or field names with fixed texts", async () => {
    const result = await submitCreditApp(application());
    expect(result).toEqual({ ok: true, leadId: expect.any(String), held: false });
    expect(leaks(JSON.stringify(await errorsOf(application({ email: "nope", zip: "x" }))))).toEqual([]);
  });
});

describe("the car whose page led to the application", () => {
  const addCar = (vin = "TESTVIN0000000001", dealerSlug = "aamotorpdx") =>
    prisma.vehicle.create({
      data: { dealerSlug, vin, stockNumber: "S1", year: 2020, make: "Honda", model: "Civic", price: 18995, mileage: 42100, bodyType: "CAR" },
    });

  test("is stored with the lead, and named in the ADF and the alert but not in the reply", async () => {
    vi.stubEnv("AI_REPLIES", "off");
    vi.stubEnv("PLATFORM_SENDING_DOMAIN", "platform.example.com");
    vi.stubEnv("EMAIL_TRANSPORT", "file"); // only for PLACEHOLDER_EMAIL
    vi.stubEnv("PLACEHOLDER_EMAIL", "dealer@example.com");
    const provider = new FakeProvider();
    setEmailTransport(provider.send);
    const { id } = await addCar();
    const lead = await submitted(application({ vehicleId: id }));
    expect(lead.vehicleId).toBe(id);
    await processLead(lead.id);
    expect(provider.step("adf").text).toContain("<vin>TESTVIN0000000001</vin>");
    expect(provider.step("alert").text).toContain("2020 Honda Civic");
    expect(provider.step("reply").text).not.toContain("Civic");
    setEmailTransport(null);
  });

  test("one that doesn't exist, isn't this dealer's or isn't an id never stops an application", async () => {
    const other = await addCar("TESTVIN0000000002", "other");
    for (const vehicleId of [other.id, "gone", "", "../x", "x".repeat(65), 5, { contains: "" }]) {
      expect((await submitted(application({ vehicleId: vehicleId as string }))).vehicleId, String(vehicleId)).toBeNull();
    }
  });

  test("the same application for another car is another one", async () => {
    const [one, two] = [await addCar(), await addCar("TESTVIN0000000002")];
    const input = application({ vehicleId: one.id });
    expect((await submitted(input)).id).toBe((await submitted(input)).id);
    expect((await submitted({ ...input, vehicleId: two.id })).vehicleId).toBe(two.id);
    expect(await prisma.lead.count()).toBe(2);
  });
});

describe("sending it more than once", () => {
  test("an exact resend returns the same lead, also with a scan, and keeps no second upload", async () => {
    const input = application({ idScan: scans.jpeg() });
    const first = await submitCreditApp(input);
    expect(await submitCreditApp({ ...input, idScan: scans.jpeg(), dob: "7/23/1984", email: "TESTY@example.com " })).toEqual(first);
    expect(await prisma.lead.count()).toBe(1);
    expect(bucket.put).toHaveBeenCalledTimes(1);
    expect(after).toHaveBeenCalledTimes(1);
  });

  test("sends that all upload before the first is saved make one lead and leave one scan", async () => {
    const input = application({ idScan: scans.jpeg() });
    // Each one uploads before any of them is saved. They get there one by one, because the local test
    // server mixes up simultaneous queries outside transactions (Postgres itself doesn't).
    let save = () => {};
    const allUploaded = new Promise<void>((resolve) => (save = resolve));
    const sends: ReturnType<typeof submitCreditApp>[] = [];
    for (let i = 1; i <= 4; i++) {
      const uploaded = new Promise<void>((resolve) => {
        bucket.put.mockImplementationOnce(() => {
          resolve();
          return allUploaded;
        });
      });
      sends.push(submitCreditApp(input));
      await uploaded;
    }
    save();
    const results = await Promise.all(sends);
    expect(results[0].ok).toBe(true);
    for (const result of results) expect(result).toEqual(results[0]);
    expect(await prisma.lead.count()).toBe(1);
    const { idScanKey } = await prisma.creditApp.findFirstOrThrow();
    expect([...bucket.objects.keys()]).toEqual([idScanKey]);
    expect(await prisma.idScanUpload.count()).toBe(0);
    expect(after).toHaveBeenCalledTimes(1);
  });

  test.each([
    ["income", { monthlyIncome: "5000" }],
    ["Social Security number", { ssn: "078-05-1120" }],
    ["scan", { idScan: scans.png() }],
  ])("with another %s it is a lead of its own", async (_, change) => {
    const input = application({ idScan: scans.jpeg() });
    const first = await submitted(input);
    expect((await submitted({ ...input, ...change })).id).not.toBe(first.id);
    expect(await prisma.creditApp.count()).toBe(2);
  });

  test("another dealer's key is refused before anything is uploaded", async () => {
    const input = application({ idScan: scans.jpeg() });
    const { id } = await submitted(input);
    await prisma.lead.update({ where: { id }, data: { dealerSlug: "other" } });
    bucket.put.mockClear();
    for (const change of [{}, { monthlyIncome: "1" }]) {
      expect(Object.keys(await errorsOf({ ...input, ...change }))).toEqual(["idempotencyKey"]);
    }
    expect(bucket.put).not.toHaveBeenCalled();
    expect(await prisma.lead.count()).toBe(1);
  });
});

describe("ID scan", () => {
  test.each([
    ["jpeg", "image/jpeg"], ["png", "image/png"], ["heic", "image/heic"], ["pdf", "application/pdf"],
  ] as const)("a %s is recognized by its content, encrypted and stored", async (kind, contentType) => {
    const lead = await submitted(application({ idScan: scans[kind]() }));
    const key = `id-scans/aamotorpdx/${lead.creditApp!.id}`;
    expect(lead.creditApp!.idScanKey).toBe(key);
    const stored = bucket.objects.get(key)!;
    for (const text of [stored, Buffer.from(stored, "base64").toString("latin1")]) {
      expect(text).not.toContain(SCAN_MARK);
      expect(text).not.toContain(Buffer.from(SCAN_MARK).toString("base64").slice(0, 12));
    }
    const scan = await readIdScan(key, ownerOf(lead));
    expect(scan.contentType).toBe(contentType);
    expect(scan.data).toEqual(Buffer.from(await scans[kind]().arrayBuffer()));
    expect(await prisma.idScanUpload.count()).toBe(0);
  });

  test("details and scans swapped between two applications don't open", async () => {
    const [a, b] = [await submitted(application({ idScan: scans.jpeg() })), await submitted(application({ idScan: scans.png() }))];
    const [keyA, keyB] = [a.creditApp!.idScanKey!, b.creditApp!.idScanKey!];
    expect(() => details({ ...a, creditApp: { ...a.creditApp!, encrypted: b.creditApp!.encrypted } })).toThrow("Could not decrypt");
    await expect(readIdScan(keyB, ownerOf(a))).rejects.toThrow("Could not decrypt"); // the row points to the other scan
    bucket.objects.set(keyA, bucket.objects.get(keyB)!);
    await expect(readIdScan(keyA, ownerOf(a))).rejects.toThrow("Could not decrypt"); // the file was replaced
    bucket.objects.set(keyB, a.creditApp!.encrypted);
    await expect(readIdScan(keyB, ownerOf(b))).rejects.toThrow("Could not decrypt");
  });

  test.each([
    ["another type under a photo's name", () => scans.disguised()],
    ["an AVIF", () => scans.avif()],
    ["an empty file", () => new File([], "id.jpg")],
    ["a file over 4 MB", () => new File([new Uint8Array([0xff, 0xd8, 0xff]), new Uint8Array(4 * 1024 * 1024)], "id.jpg")],
    ["something that is not a file", () => "id.jpg"],
  ])("refuses %s", async (_, idScan) => {
    expect(Object.keys(await errorsOf(application({ idScan: idScan() })))).toEqual(["idScan"]);
    expect(bucket.put).not.toHaveBeenCalled();
    expect(await prisma.lead.count()).toBe(0);
  });

  test("a file of exactly 4 MB is accepted", async () => {
    const start = new Uint8Array([0xff, 0xd8, 0xff]);
    await submitted(application({ idScan: new File([start, new Uint8Array(MAX_SCAN_BYTES - 3)], "id.jpg") }));
  });

  describe("in local files", () => {
    const folder = path.join(process.cwd(), ".id-scans-e2e");
    const empty = () => rm(folder, { recursive: true, force: true });
    beforeEach(async () => {
      await empty();
      vi.stubEnv("ID_SCAN_STORAGE", "file");
      vi.stubEnv("E2E_BUILD", "1");
    });
    afterEach(empty);

    test("keeps encrypted files and deletes them, twice without complaint", async () => {
      const key = "id-scans/aamotorpdx/some-id";
      const owner = { dealerSlug: "aamotorpdx", creditAppId: "some-id" };
      await storeIdScan(key, owner, Buffer.from(SCAN_MARK), "application/pdf");
      const [name] = await readdir(folder);
      expect(await readFile(path.join(folder, name), "utf8")).not.toContain(SCAN_MARK);
      expect((await readIdScan(key, owner)).data.toString()).toBe(SCAN_MARK);
      await deleteIdScan(key);
      await deleteIdScan(key);
      expect(await readdir(folder)).toEqual([]);
      expect(bucket.put).not.toHaveBeenCalled();
    });

    test("refuses to run in production, and an unknown setting", async () => {
      const store = () => storeIdScan("id-scans/a/b", { dealerSlug: "a", creditAppId: "b" }, Buffer.from("x"), "application/pdf");
      vi.stubEnv("VERCEL", "1");
      await expect(store()).rejects.toMatchObject({ code: "file_storage_in_production" });
      vi.stubEnv("VERCEL", "");
      vi.stubEnv("E2E_BUILD", "");
      vi.stubEnv("NODE_ENV", "production");
      await expect(store()).rejects.toMatchObject({ code: "file_storage_in_production" });
      vi.stubEnv("ID_SCAN_STORAGE", "cloud");
      await expect(store()).rejects.toMatchObject({ code: "unknown_storage" });
    });
  });
});

describe("a failure at any stage saves nothing, logs nothing sensitive and says what to do", () => {
  // Errors that quote everything, as database and network libraries may.
  const talkative = () => new Error(`Invalid invocation: ${SENSITIVE.join(" ")} ${SCAN_MARK}`);

  async function failing(input = application({ idScan: scans.jpeg() })) {
    let errors: Record<string, string> = {};
    const output = await outputOf(async () => {
      errors = await errorsOf(input);
      // What is left for after the answer, side by side as Next does it.
      await Promise.all(after.mock.calls.splice(0).map(([task]) => task()));
    });
    expect(leaks(output + JSON.stringify(errors))).toEqual([]);
    expect(output).not.toContain(SCAN_MARK);
    expect(output).not.toMatch(/testy/i);
    expect(output).not.toBe("");
    return errors;
  }
  /** What the owner hears of: how many, and a short code. */
  const counted = async () => (await prisma.failedApplications.findMany()).map(({ dealerSlug, code, forms }) => [dealerSlug, code, forms]);
  const nothingSaved = async () => expect([await prisma.lead.count(), await prisma.creditApp.count()]).toEqual([0, 0]);

  test.each([["missing", ""], ["wrong", "not-a-key"]])("the encryption key is %s", async (_, key) => {
    vi.stubEnv("PII_ENCRYPTION_KEY", key);
    const errors = await failing();
    expect(Object.keys(errors)).toEqual(["form"]);
    expect(errors.form).toContain(`call us at ${PHONE}`);
    expect(bucket.put).not.toHaveBeenCalled();
    expect(await counted()).toEqual([["aamotorpdx", "encryption_key", 1]]);
    await nothingSaved();
  });

  test("the upload fails", async () => {
    bucket.put.mockRejectedValue(talkative());
    const errors = await failing();
    expect(Object.keys(errors)).toEqual(["scanUpload"]);
    await nothingSaved();
    expect(await counted()).toEqual([["aamotorpdx", "id_storage", 1]]);
    // Again, or without the scan.
    bucket.put.mockReset();
    await submitted(application());
  });

  test("the note about the upload cannot be saved, so nothing is uploaded", async () => {
    vi.spyOn(prisma.idScanUpload, "create").mockRejectedValue(talkative());
    expect(Object.keys(await failing())).toEqual(["scanUpload"]);
    expect(bucket.put).not.toHaveBeenCalled();
    await nothingSaved();
  });

  test("looking for an earlier lead fails", async () => {
    vi.spyOn(prisma.lead, "findMany").mockRejectedValue(talkative());
    expect((await failing()).form).toContain(PHONE);
    expect(bucket.put).not.toHaveBeenCalled();
    await nothingSaved();
  });

  test("saving fails, and the upload is deleted", async () => {
    const transaction = vi.spyOn(prisma, "$transaction").mockRejectedValueOnce(talkative());
    expect((await failing()).form).toContain(PHONE);
    expect(await counted()).toEqual([["aamotorpdx", "error", 1]]);
    expect(transaction).toHaveBeenCalled();
    expect(bucket.put).toHaveBeenCalledTimes(1);
    expect(bucket.objects.size).toBe(0);
    expect(await prisma.idScanUpload.count()).toBe(0);
    await nothingSaved();
  });

  test("the lead and its application are saved together or not at all", async () => {
    await prisma.$executeRawUnsafe(`ALTER TABLE "CreditApp" ADD CONSTRAINT refuse_all CHECK (false) NOT VALID`);
    try {
      expect((await failing()).form).toContain(PHONE);
      expect(bucket.objects.size).toBe(0);
      await nothingSaved();
    } finally {
      await prisma.$executeRawUnsafe(`ALTER TABLE "CreditApp" DROP CONSTRAINT refuse_all`);
    }
  });

  test("saving and the clean-up both fail: the purge finds the upload later", async () => {
    vi.spyOn(prisma, "$transaction").mockRejectedValueOnce(talkative());
    bucket.remove.mockRejectedValueOnce(talkative());
    await failing();
    expect(bucket.objects.size).toBe(1);
    expect(await prisma.idScanUpload.count()).toBe(1);
  });

  test("a lead saved although its answer was lost keeps its scan", async () => {
    const real = prisma.$transaction.bind(prisma);
    vi.spyOn(prisma, "$transaction").mockImplementationOnce((async (run: never) => {
      await real(run);
      throw talkative();
    }) as never);
    const input = application({ idScan: scans.jpeg() });
    await failing(input);
    const { idScanKey } = await prisma.creditApp.findFirstOrThrow();
    expect([...bucket.objects.keys()]).toEqual([idScanKey]);
    expect(await counted()).toEqual([]); // the owner hears nothing of it
    // And it was worked on, although nobody could tell the shopper that it was saved.
    expect((await prisma.lead.findFirstOrThrow()).attempts).toBe(1);
    expect((await submitCreditApp(input)).ok).toBe(true);
    expect(await prisma.lead.count()).toBe(1);
  });

  test("an email step fails", async () => {
    vi.stubEnv("AI_REPLIES", "off");
    vi.stubEnv("PLATFORM_SENDING_DOMAIN", "platform.example.com");
    const { id } = await submitted(application());
    setEmailTransport(async () => {
      throw talkative();
    });
    try {
      expect(leaks(await outputOf(() => processLead(id)))).toEqual([]);
      expect(leaks(await dumpDatabase())).toEqual([]);
    } finally {
      setEmailTransport(null);
    }
  });
});

describe("purge", () => {
  const run = (secret = "s3cret-value") =>
    purge(new NextRequest("http://cron.example.com/api/cron/purge-pii", { headers: { authorization: `Bearer ${secret}` } }));
  const result = async () => (await run()).json();
  const overdue = (id: string) => prisma.creditApp.update({ where: { id }, data: { purgeAfter: new Date(Date.now() - 1000) } });

  const DONE = { cleared: 0, scansDeleted: 0, strayScans: 0, loginAttempts: 0, logins: 0, visitorKeys: 0, refusalCounts: 0, failureCounts: 0, failed: 0, left: 0, codes: [] };

  /** An application whose time is up, with or without a scan, made without the form and its hourly limit. */
  async function dueApp(id: string, hasScan = true) {
    const idScanKey = hasScan ? `id-scans/aamotorpdx/${id}` : null;
    if (idScanKey) bucket.objects.set(idScanKey, "x");
    await prisma.lead.create({
      data: {
        dealerSlug: "aamotorpdx", type: "FINANCE", idempotencyKey: `made-from-${id}`, firstName: "T", lastName: "M", email: "t@example.com",
        creditApp: { create: { id, encrypted: "secret", idScanKey, purgeAfter: new Date(Date.now() - 1000) } },
      },
    });
  }
  async function strayScan(id: string) {
    const key = `id-scans/aamotorpdx/${id}`;
    bucket.objects.set(key, "x");
    await prisma.idScanUpload.create({ data: { key, createdAt: new Date(Date.now() - 2 * HOUR) } });
  }
  const secretsLeft = () => prisma.creditApp.count({ where: { NOT: { encrypted: "" } } });

  beforeEach(() => vi.stubEnv("CRON_SECRET", "s3cret-value"));

  test("refuses a request without the secret", async () => {
    const { creditApp } = await submitted(application());
    await overdue(creditApp!.id);
    expect((await run("wrong")).status).toBe(401);
    expect((await prisma.creditApp.findFirstOrThrow()).purgedAt).toBeNull();
  });

  const lastSuccess = async () => (await prisma.jobRun.findUnique({ where: { name: "purge-pii" } }))?.lastSuccessAt ?? null;

  test("notes its success only if nothing failed or was left", async () => {
    await dueApp("one");
    bucket.remove.mockRejectedValueOnce(Object.assign(new Error("x"), { code: "ETIMEDOUT" }));
    await outputOf(async () => expect((await run()).status).toBe(500));
    expect(await lastSuccess()).toBeNull();
    expect((await run()).status).toBe(200);
    expect(Date.now() - (await lastSuccess())!.getTime()).toBeLessThan(5_000);
  });

  test("tells the owner if the retry job is dead", async () => {
    vi.stubEnv("OWNER_ALERT_EMAIL", "sam@owner.example.com");
    vi.stubEnv("PLATFORM_SENDING_DOMAIN", "platform.example.com");
    const provider = new FakeProvider();
    setEmailTransport(provider.send);
    await prisma.jobRun.create({ data: { name: "retry-leads", lastSuccessAt: new Date(Date.now() - 60 * 60_000) } });
    await run();
    setEmailTransport(null);
    expect(provider.delivered).toHaveLength(1);
    expect(provider.delivered[0].text).toContain("sends unfinished emails");
  });

  test("purge clears encrypted blob and deletes ID scan after purgeAfter", async () => {
    const due = await submitted(application({ idScan: scans.jpeg() }));
    const later = await submitted(application({ idScan: scans.png() }));
    await overdue(due.creditApp!.id);
    expect(await result()).toEqual({ ...DONE, cleared: 1, scansDeleted: 1 });

    expect(await prisma.creditApp.findUnique({ where: { id: due.creditApp!.id } })).toMatchObject({
      encrypted: "", idScanKey: null, purgedAt: expect.any(Date),
    });
    const lead = await prisma.lead.findUniqueOrThrow({ where: { id: due.id } });
    expect(lead.email).toBe("testy@example.com"); // the lead itself stays
    expect(lead.idempotencyKey).toBe(`purged:${due.id}`); // nothing computed from the application does

    expect([...bucket.objects.keys()]).toEqual([later.creditApp!.idScanKey]);
    expect(details(later).ssn).toBe(SPECIMEN_SSN);
    expect((await prisma.creditApp.findUnique({ where: { id: later.creditApp!.id } }))?.purgedAt).toBeNull();
  });

  test("a second run changes nothing", async () => {
    const { creditApp } = await submitted(application({ idScan: scans.jpeg() }));
    await overdue(creditApp!.id);
    await Promise.all([run(), run()]);
    const purged = await prisma.creditApp.findFirstOrThrow();
    expect(await result()).toEqual(DONE);
    expect(await prisma.creditApp.findFirstOrThrow()).toEqual(purged);
  });

  test("without a scan it is done in one go", async () => {
    await dueApp("plain", false);
    const response = await run();
    expect([response.status, await response.json()]).toEqual([200, { ...DONE, cleared: 1 }]);
    expect(await prisma.creditApp.findFirstOrThrow()).toMatchObject({ encrypted: "", purgedAt: expect.any(Date) });
  });

  test("old login attempts go too, and a failure there shows", async () => {
    const attempt = (hours: number) => ({ accountKey: "a", addressKey: "b", at: new Date(Date.now() - hours * HOUR) });
    await prisma.loginAttempt.createMany({ data: [attempt(0.1), attempt(0.3), attempt(50)] });
    await dueApp("plain", false);
    vi.spyOn(prisma.loginAttempt, "deleteMany").mockRejectedValueOnce(Object.assign(new Error("down"), { code: "P1001" }));
    await outputOf(async () => {
      const response = await run();
      expect([response.status, await response.json()]).toEqual([500, { ...DONE, cleared: 1, failed: 1, codes: ["P1001"] }]);
    });
    expect(await result()).toEqual({ ...DONE, loginAttempts: 2 });
    expect(await prisma.loginAttempt.count()).toBe(1);
  });

  test("one failure doesn't stop the others", async () => {
    for (const id of ["stuck", "fine"]) await dueApp(id);
    bucket.remove.mockImplementation((key: string) => {
      if (key.endsWith("stuck")) throw new Error(`cannot delete ${SENSITIVE.join(" ")}`);
    });
    const output = await outputOf(async () => {
      const response = await run();
      expect([response.status, await response.json()]).toEqual([500, { ...DONE, cleared: 2, scansDeleted: 1, failed: 1, codes: ["Error"] }]);
    });
    expect(output).toContain("stuck");
    expect(leaks(output)).toEqual([]);
  });

  test("when no scan can be deleted, all details go all the same, and the next run deletes the scans", async () => {
    for (const id of ["a", "b", "c"]) await dueApp(id);
    await dueApp("plain", false);
    await strayScan("stray");
    bucket.remove.mockRejectedValue(Object.assign(new Error("down"), { name: "ServiceUnavailable" }));
    await outputOf(async () => {
      const response = await run();
      expect([response.status, await response.json()]).toEqual([500, { ...DONE, cleared: 4, failed: 4, codes: ["ServiceUnavailable"] }]);
    });
    for (const { id, leadId, encrypted, idScanKey, purgedAt } of await prisma.creditApp.findMany()) {
      expect(encrypted).toBe("");
      expect((await prisma.lead.findUniqueOrThrow({ where: { id: leadId! } })).idempotencyKey).toBe(`purged:${leadId}`);
      // The key stays until the scan is gone, and until then the application doesn't count as purged.
      if (id === "plain") expect(purgedAt).not.toBeNull();
      else expect([idScanKey, purgedAt]).toEqual([`id-scans/aamotorpdx/${id}`, null]);
    }

    bucket.remove.mockReset();
    const response = await run();
    expect([response.status, await response.json()]).toEqual([200, { ...DONE, scansDeleted: 3, strayScans: 1 }]);
    expect(bucket.objects.size).toBe(0);
    expect(await prisma.creditApp.count({ where: { OR: [{ purgedAt: null }, { idScanKey: { not: null } }] } })).toBe(0);
    expect(await result()).toEqual(DONE);
  });

  test("details that can't be cleared are reported, and their scan waits for them", async () => {
    await dueApp("a");
    vi.spyOn(prisma, "$transaction").mockRejectedValueOnce(Object.assign(new Error("x"), { code: "P2034" }));
    await outputOf(async () => {
      const response = await run();
      expect([response.status, await response.json()]).toEqual([500, { ...DONE, failed: 1, codes: ["P2034"] }]);
    });
    expect(await result()).toEqual({ ...DONE, cleared: 1, scansDeleted: 1 });
  });

  describe("while the bucket hangs", () => {
    const LIMIT = 10_000; // what bucket.ts allows one deletion
    const isStuck = (key: string) => key.includes("stuck");
    let hanging: number; // how many deletions have started to hang
    const hang = () => {
      hanging++;
      return new Promise((_, reject) => setTimeout(() => reject(new DOMException("", "TimeoutError")), LIMIT));
    };
    beforeEach(() => {
      hanging = 0;
      vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"] });
      bucket.remove.mockImplementation((key: string) => (isStuck(key) ? hang() : undefined));
    });

    /** Runs the job on a fake clock that stands still during database work. */
    async function timedRun() {
      const start = Date.now();
      let response: Response | undefined;
      let seen = hanging;
      await outputOf(async () => {
        const running = run().then((r) => (response = r));
        while (!response) {
          for (let i = 0; !response && hanging === seen; i++) {
            if (i > 20_000) throw new Error("Nothing happened");
            await new Promise((resolve) => setImmediate(resolve));
          }
          if (response) break;
          seen = hanging;
          await vi.advanceTimersByTimeAsync(LIMIT);
        }
        await running;
      });
      return { status: response!.status, counts: await response!.json(), seconds: (Date.now() - start) / 1000 };
    }

    test("every due application is cleared first, and the run ends in time and says what is left", async () => {
      for (let i = 0; i < 30; i++) await dueApp(`stuck-${i}`);
      await dueApp("plain", false);
      let leftAtFirstDeletion: number | undefined;
      bucket.remove.mockImplementation(async () => {
        leftAtFirstDeletion ??= await secretsLeft();
        return hang();
      });
      const { status, counts, seconds } = await timedRun();
      expect(leftAtFirstDeletion).toBe(0);
      expect(status).toBe(500);
      expect(counts).toEqual({ ...DONE, cleared: 31, failed: 24, left: 6, codes: ["TimeoutError"] });
      expect(seconds).toBe(240); // the host allows 300
    });

    test("the same hanging scans don't keep the others from being deleted", async () => {
      for (let i = 0; i < 20; i++) await dueApp(`stuck-${i}`);
      for (let i = 0; i < 10; i++) await strayScan(`stuck-stray-${i}`);
      await dueApp("fine");
      await strayScan("fine-stray");
      const others = () => [...bucket.objects.keys()].filter((key) => !isStuck(key)).length;
      // Each run reaches each scan with a chance of about 3 in 4.
      for (let i = 0; i < 15 && others() > 0; i++) expect((await timedRun()).seconds).toBeLessThanOrEqual(250);
      expect(others()).toBe(0);
      expect(await prisma.creditApp.findUniqueOrThrow({ where: { id: "fine" } })).toMatchObject({ idScanKey: null, purgedAt: expect.any(Date) });
    }, 60_000);
  });

  test("removes an upload that a crash left without an application, but not one in progress", async () => {
    await storeIdScan("id-scans/aamotorpdx/crashed", { dealerSlug: "aamotorpdx", creditAppId: "crashed" }, Buffer.from("x"), "application/pdf");
    await storeIdScan("id-scans/aamotorpdx/in-progress", { dealerSlug: "aamotorpdx", creditAppId: "in-progress" }, Buffer.from("x"), "application/pdf");
    await prisma.idScanUpload.update({ where: { key: "id-scans/aamotorpdx/crashed" }, data: { createdAt: new Date(Date.now() - 2 * HOUR) } });
    const kept = await submitted(application({ idScan: scans.jpeg() }));
    expect(await result()).toEqual({ ...DONE, strayScans: 1 });
    expect([...bucket.objects.keys()].sort()).toEqual(["id-scans/aamotorpdx/in-progress", kept.creditApp!.idScanKey].sort());
    expect(await prisma.idScanUpload.count()).toBe(1);
  });

  test("when the database is down it answers 500 with a code", async () => {
    vi.spyOn(prisma.creditApp, "findMany").mockRejectedValue(
      new Prisma.PrismaClientKnownRequestError(SENSITIVE.join(" "), { code: "P1001", clientVersion: "" }),
    );
    const output = await outputOf(async () => expect((await run()).status).toBe(500));
    expect(output).toContain("P1001");
    expect(leaks(output)).toEqual([]);
  });
});
