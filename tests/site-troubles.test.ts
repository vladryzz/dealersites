import { inspect } from "node:util";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { prisma } from "@/db/client";
import { setEmailTransport } from "@/leads/email";
import { sendDueNotices } from "@/leads/notice";
import { checkForTrouble } from "@/watch/owner-alert";
import { TEST_KEY } from "./helpers/credit";
import { resetDb } from "./helpers/db";
import { FakeProvider } from "./helpers/email";
import { makeApplication, makeLead } from "./helpers/leads";
import { consoleOf, fakeRequest } from "./helpers/request";

// Troubles around credit applications: the encryption key, the storage for ID photos, applications that weren't saved
// and somebody who opens very many. The owner gets an email, and the admin page shows the same.

const { bucket } = vi.hoisted(() => ({ bucket: { objects: new Map<string, string>(), put: vi.fn(), remove: vi.fn(), seen: [] as string[] } }));
vi.mock("@/storage/bucket", () => ({
  putObjectText: async (key: string, text: string) => {
    bucket.seen.push(key, text);
    await bucket.put();
    bucket.objects.set(key, text);
  },
  getObjectText: async (key: string) => bucket.objects.get(key)!,
  deleteObject: async (key: string) => {
    await bucket.remove();
    bucket.objects.delete(key);
  },
}));
vi.mock("next/headers", async () => (await import("./helpers/request")).nextHeaders());
vi.mock("@/auth/session", async (original) => ({
  ...(await original<typeof import("@/auth/session")>()),
  requireUser: async () => ({ id: "u", email: "sam@example.com", role: "OWNER", dealerSlug: null }),
}));
const { default: AdminPage } = await import("@/app/(platform)/admin/page");
const { noteFailedApplication } = await import("@/credit/failures");
const { keyState } = await import("@/credit/key-check");
const { MANY_OPENINGS } = await import("@/watch/openings");
const { MANY_WRONG_CODES } = await import("@/watch/wrong-codes");
const { testScanStorage } = await import("@/watch/storage-test");

const SLUG = "aamotorpdx";
const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const OTHER_KEY = Buffer.alloc(32, 7).toString("base64");
const later = (ms: number) => vi.setSystemTime(Date.now() + ms);
const page = async () => inspect(await AdminPage(), { depth: null }).replace(/\s+/g, " ");
const keys = async () => (await prisma.trouble.findMany({ where: { isOn: true } })).map(({ key }) => key);

/** One run of the watch while the jobs and the import are fine. Returns what the owner was sent. */
async function watch(): Promise<string[]> {
  for (const name of ["retry-leads", "import-inventory", "purge-pii"]) {
    await prisma.jobRun.upsert({ where: { name }, create: { name, lastSuccessAt: new Date() }, update: { lastSuccessAt: new Date() } });
  }
  await prisma.importRun.create({ data: { dealerSlug: SLUG, ok: true, rows: 1, added: 0, updated: 0, sold: 0 } });
  const before = provider.delivered.length;
  expect(await checkForTrouble()).toBe(true);
  await sendDueNotices();
  return provider.delivered.slice(before).map(({ subject, text }) => `${subject}\n${text}`);
}

let provider: FakeProvider;
beforeEach(async () => {
  await resetDb();
  fakeRequest.reset();
  vi.useFakeTimers({ toFake: ["Date"], now: new Date("2026-12-16T18:00:00Z") });
  provider = new FakeProvider();
  setEmailTransport(provider.send);
  bucket.objects.clear();
  bucket.put.mockReset();
  bucket.remove.mockReset();
  bucket.seen.length = 0;
  vi.stubEnv("PLATFORM_SENDING_DOMAIN", "platform.example.com");
  vi.stubEnv("OWNER_ALERT_EMAIL", "sam@owner.example.com");
  vi.stubEnv("PII_ENCRYPTION_KEY", TEST_KEY);
  vi.stubEnv("PII_ENCRYPTION_KEY_OLD", "");
  vi.stubEnv("ID_SCAN_STORAGE", "");
  // The first email to an address says only that it is used now.
  expect(await watch()).toEqual([expect.stringContaining("Alerts now go to this address")]);
  expect(await watch()).toEqual([]);
});
afterEach(() => {
  setEmailTransport(null);
  vi.useRealTimers();
  vi.unstubAllEnvs();
});

describe("the encryption key", () => {
  test("a wrong one shows at the next check, and the right one ends it", async () => {
    vi.stubEnv("PII_ENCRYPTION_KEY", OTHER_KEY);
    const [email] = await watch();
    expect(email).toContain("All dealers: The encryption key isn't the one");
    expect(email).not.toContain(OTHER_KEY);
    expect(await page()).toContain("The encryption key isn't the one");
    later(2 * HOUR);
    vi.stubEnv("PII_ENCRYPTION_KEY", TEST_KEY);
    expect((await watch())[0]).toContain("can be read again");
    expect(await page()).not.toContain("The encryption key isn't the one");
  });

  test("a new one is right while the one before is there too", async () => {
    vi.stubEnv("PII_ENCRYPTION_KEY", OTHER_KEY);
    vi.stubEnv("PII_ENCRYPTION_KEY_OLD", TEST_KEY);
    expect(await keyState()).toBe("ok");
    expect(await watch()).toEqual([]);
  });

  test.each(["", "not-a-key"])("in production a missing or damaged one is a trouble: %j", async (key) => {
    vi.stubEnv("PII_ENCRYPTION_KEY", key);
    expect(await watch()).toEqual([]);
    vi.stubEnv("NODE_ENV", "production");
    vi.stubEnv("SESSION_SECRET", "x".repeat(40));
    vi.stubEnv("ID_SCAN_STORAGE", "file");
    const [email] = await watch();
    expect(email).toContain("take no credit applications");
    if (key) expect(email).not.toContain(key);
  });

  test("the stored check value holds nothing but the known text", async () => {
    const { payload } = await prisma.keyCheck.findFirstOrThrow();
    expect(payload).toMatch(/^[0-9a-f]{8}:/);
  });
});

test("in production missing settings for logins and for the storage are troubles", async () => {
  vi.stubEnv("NODE_ENV", "production");
  vi.stubEnv("SESSION_SECRET", "short");
  for (const name of ["S3_ENDPOINT", "S3_BUCKET", "S3_ACCESS_KEY", "S3_SECRET_KEY"]) vi.stubEnv(name, "");
  await watch();
  expect((await keys()).sort()).toEqual(["all:scan-storage", "all:session-secret"]);
});

describe("the storage for ID photos", () => {
  const down = () => bucket.put.mockRejectedValue(Object.assign(new Error("secret words"), { name: "ServiceUnavailable" }));

  test("is tested once a day, with nothing personal, and nothing stays there", async () => {
    await testScanStorage();
    expect(bucket.seen[0]).toMatch(/^id-scans\/storage-test\//);
    expect(bucket.objects.size).toBe(0);
    expect(await prisma.idScanUpload.count()).toBe(0);
    later(23 * HOUR);
    await testScanStorage();
    expect(bucket.put).toHaveBeenCalledTimes(1);
    later(HOUR);
    await testScanStorage();
    expect(bucket.put).toHaveBeenCalledTimes(2);
  });

  test("a failed test is a trouble until one works, which is tried every 10 minutes", async () => {
    down();
    const output = await consoleOf(() => testScanStorage());
    expect(output).toContain("ServiceUnavailable");
    expect(output).not.toContain("secret words");
    expect((await watch())[0]).toContain("The storage for ID photos failed its test");
    expect(await page()).toContain("The storage for ID photos failed its test");
    later(9 * MINUTE);
    await testScanStorage();
    expect(bucket.put).toHaveBeenCalledTimes(1);
    bucket.put.mockReset();
    later(2 * HOUR);
    await testScanStorage();
    expect((await watch())[0]).toContain("passed its test");
  });

  test("a file that comes back changed, or can't be deleted, fails the test", async () => {
    bucket.remove.mockRejectedValueOnce(Object.assign(new Error("x"), { name: "AccessDenied" }));
    expect(await consoleOf(() => testScanStorage())).toContain("AccessDenied");
    // Its note is still there, so the purge tries again.
    expect(await prisma.idScanUpload.count()).toBe(1);
  });
});

describe("applications that weren't saved", () => {
  test("are a trouble from the first, without a word about the shopper, until a later one is saved", async () => {
    await noteFailedApplication(SLUG, "error");
    const [email] = await watch();
    expect(email).toContain("1 credit application may not have been saved in the last 24 hours");
    expect(email).not.toMatch(/nothing of/i); // nobody knows that
    expect(await page()).toContain("Applications maybe not saved: 1");
    later(2 * HOUR);
    await makeLead(); // another kind of form proves nothing
    expect(await watch()).toEqual([]);
    await makeApplication({ lead: { createdAt: new Date() } });
    expect((await watch())[0]).toContain("A later credit application was saved");
    expect(await page()).not.toContain("Applications maybe not saved");
  });

  test("after a problem with the storage only one with a scan proves that it works", async () => {
    await noteFailedApplication(SLUG, "id_storage");
    later(MINUTE);
    const { creditApp } = await makeApplication({ lead: { createdAt: new Date() } });
    await watch();
    expect(await keys()).toEqual([`${SLUG}:applications`]);
    await prisma.creditApp.update({ where: { id: creditApp.id }, data: { idScanKey: "id-scans/aamotorpdx/x" } });
    await watch();
    expect(await keys()).toEqual([]);
  });

  test("count for 24 hours, and for their own dealer only", async () => {
    await noteFailedApplication("other", "error");
    await watch();
    expect(await keys()).toEqual([]);
    await Promise.all([1, 2, 3].map(() => noteFailedApplication(SLUG, "error")));
    expect((await watch())[0]).toContain("3 credit applications may not have been saved");
    later(25 * HOUR);
    await watch();
    expect(await keys()).toEqual([]);
  });
});

describe("somebody who opens very many applications", () => {
  const user = (email: string, role: "OWNER" | "DEALER") =>
    prisma.user.create({ data: { email, passwordHash: "x", role, dealerSlug: role === "DEALER" ? SLUG : null } });
  const apps = async (count: number) => {
    const ids = [];
    for (let i = 0; i < count; i++) ids.push((await makeApplication()).creditApp.id);
    return ids;
  };
  const open = (userId: string, ids: string[]) => prisma.creditAppAccess.createMany({ data: ids.map((creditAppId) => ({ creditAppId, userId, part: "DETAILS" as const, at: new Date() })) });

  test("is a trouble at the limit, counted by person and by different applications", async () => {
    const ids = await apps(MANY_OPENINGS);
    const [pat, kim] = [await user("pat@example.com", "DEALER"), await user("kim@example.com", "DEALER")];
    await open(pat.id, ids.slice(1));
    await open(pat.id, ids.slice(1)); // the same ones again
    await open(kim.id, ids.slice(0, 1));
    expect(await watch()).toEqual([]);
    await open(pat.id, ids.slice(0, 1));
    const [email] = await watch();
    expect(email).toContain(`One person at the dealer opened ${MANY_OPENINGS} different credit applications within 24 hours`);
    expect(email).not.toMatch(/pat@|testy|mcsample/i);
    expect(await page()).toContain(`One login opened ${MANY_OPENINGS} applications`);
    later(25 * HOUR);
    await watch();
    expect(await keys()).toEqual([]);
  });

  test("also if it is an owner's login", async () => {
    await open((await user("owner@example.com", "OWNER")).id, await apps(MANY_OPENINGS));
    expect((await watch())[0]).toContain(`All dealers: An owner's login opened ${MANY_OPENINGS}`);
  });
});

describe("many wrong codes after the right password", () => {
  const user = (email: string, role: "OWNER" | "DEALER") =>
    prisma.user.create({ data: { email, passwordHash: "x", role, dealerSlug: role === "DEALER" ? SLUG : null } });
  const wrong = (userId: string, count: number, step: "CODE" | "RECOVERY_CODE" | "PASSWORD" | "SETUP" = "CODE") =>
    prisma.loginEvent.createMany({ data: Array.from({ length: count }, () => ({ userId, step, ok: false, at: new Date() })) });

  test("are told once a day for each login, without saying whose", async () => {
    const [pat, kim] = [await user("pat@example.com", "DEALER"), await user("kim@example.com", "DEALER")];
    await wrong(pat.id, MANY_WRONG_CODES - 1);
    await wrong(pat.id, 20, "PASSWORD"); // anybody can do that
    await wrong(pat.id, 20, "SETUP");
    await wrong(kim.id, 1);
    expect(await watch()).toEqual([]);
    await wrong(pat.id, 1, "RECOVERY_CODE");
    const [email] = await watch();
    expect(email).toContain("A&A MOTOR PDX: Somebody who knows the password of one login typed");
    expect(email).not.toMatch(/pat@|\d{6}/);
    expect(await page()).toContain("A&A MOTOR PDX: Somebody who knows the password");
    for (let hour = 0; hour < 20; hour++) {
      later(HOUR);
      await wrong(pat.id, 10);
      expect(await watch()).toEqual([]);
    }
    await wrong(kim.id, MANY_WRONG_CODES); // another login is news
    expect(await watch()).toHaveLength(1);
    later(25 * HOUR);
    await watch();
    expect(await keys()).toEqual([]);
  });

  test("spread over the day they are typing mistakes; an owner's login counts too", async () => {
    const sam = await user("sam@example.com", "OWNER");
    for (let i = 0; i < MANY_WRONG_CODES; i++) {
      await wrong(sam.id, 1);
      later(HOUR);
    }
    expect(await watch()).toEqual([]);
    await wrong(sam.id, MANY_WRONG_CODES);
    expect((await watch())[0]).toContain("All dealers: Somebody who knows the password of an owner's login typed");
  });
});

test("a scan that outlived its lead still counts as an overdue deletion", async () => {
  const { creditApp } = await makeApplication();
  await prisma.creditApp.update({
    where: { id: creditApp.id },
    data: { leadId: null, encrypted: "", idScanKey: `id-scans/${SLUG}/${creditApp.id}`, purgeAfter: new Date(Date.now() - 27 * HOUR) },
  });
  await watch();
  expect(await keys()).toEqual([`${SLUG}:deletions`]);
});
