import { inspect } from "node:util";
import { text } from "node:stream/consumers";
import type { ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { prerenderToNodeStream } from "react-dom/static";
import { afterAll, afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { prisma } from "@/db/client";
import { resetDb } from "./helpers/db";
import { leaks, SCAN_MARK, scans, TEST_KEY } from "./helpers/credit";
import { makeApplication, makeLead } from "./helpers/leads";
import { consoleOf, fakeRequest, nextHeaders, outcome } from "./helpers/request";

const { bucket, decrypted } = vi.hoisted(() => ({
  bucket: { objects: new Map<string, string>(), get: vi.fn() },
  decrypted: vi.fn(),
}));
vi.mock("next/headers", () => nextHeaders());
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("@/db/lock", async (original) => {
  const { takeLock } = await original<typeof import("@/db/lock")>();
  return { takeLock: vi.fn(takeLock) };
});
vi.mock("@/storage/bucket", () => ({
  putObjectText: async (key: string, text: string) => void bucket.objects.set(key, text),
  getObjectText: async (key: string) => {
    await bucket.get(key);
    return bucket.objects.get(key)!;
  },
  deleteObject: async (key: string) => void bucket.objects.delete(key),
}));
vi.mock("@/credit/crypto", async (original) => {
  const crypto = await original<typeof import("@/credit/crypto")>();
  return {
    ...crypto,
    decryptPII: (...args: Parameters<typeof crypto.decryptPII>) => {
      // Not the app of somebody's login.
      if (args[1].kind === "credit-app" || args[1].kind === "id-scan") decrypted();
      return crypto.decryptPII(...args);
    },
  };
});

const { revalidatePath } = await import("next/cache");
const { takeLock } = await import("@/db/lock");
const { logout } = await import("@/auth/session");
const { signInFully } = await import("./helpers/login");
const { saveUser } = await import("@/auth/users");
const { getLead, LEADS_PER_PAGE, listLeads } = await import("@/portal/leads");
const { viewCreditApp, viewSsn } = await import("@/credit/view");
const { deleteApplicationEarly, deleteLead, resetDealersSecondStep, setWebsiteState } = await import("@/portal/owner-actions");
const { GET: purge } = await import("@/app/api/cron/purge-pii/route");
const { storeIdScan } = await import("@/credit/storage");
const { POST: scanRoute } = await import("@/app/(platform)/portal/leads/[id]/id-scan/route");
const { default: LeadPage } = await import("@/app/(platform)/portal/leads/[id]/page");
const { default: PortalPage } = await import("@/app/(platform)/portal/page");
const { default: AdminPage } = await import("@/app/(platform)/admin/page");
const { default: AdminDealerPage } = await import("@/app/(platform)/admin/dealers/[slug]/page");

const { default: NotFound } = await import("@/app/(platform)/not-found");

const PASSWORD = "quiet-harbor-52";
const HOST = "app.platform.example.com";
const accesses = () => prisma.creditAppAccess.findMany({ orderBy: { at: "asc" } });
const askForScan = (id: string, headers: Record<string, string> = { origin: `https://${HOST}` }) =>
  scanRoute(new Request(`https://${HOST}/portal/leads/${id}/id-scan`, { method: "POST", headers: { host: HOST, ...headers } }), { params: Promise.resolve({ id }) });
const openLeadPage = (id: string) => LeadPage({ params: Promise.resolve({ id }) });
const openPortal = (before?: string) => PortalPage({ searchParams: Promise.resolve({ before }) });

/** Makes writing an access row fail, as when the database refuses it. */
async function withoutAccessLog(run: () => Promise<void>) {
  await prisma.$executeRawUnsafe(`ALTER TABLE "CreditAppAccess" ADD CONSTRAINT refuse_all CHECK (false) NOT VALID`);
  try {
    await run();
  } finally {
    await prisma.$executeRawUnsafe(`ALTER TABLE "CreditAppAccess" DROP CONSTRAINT refuse_all`);
  }
}

/** As before the migration that brings the table. */
async function withoutAccounts(run: () => Promise<void>) {
  await prisma.$executeRawUnsafe(`ALTER TABLE "DealerAccount" RENAME TO "DealerAccountAway"`);
  try {
    await run();
  } finally {
    await prisma.$executeRawUnsafe(`ALTER TABLE "DealerAccountAway" RENAME TO "DealerAccount"`);
  }
}

async function withScan(file: File, app: Parameters<typeof makeApplication>[0] = {}) {
  const made = await makeApplication(app);
  const key = `id-scans/aamotorpdx/${made.creditApp.id}`;
  const type = { "\xff": "image/jpeg", "\x89": "image/png", "%": "application/pdf", "\0": "image/heic" } as const;
  const bytes = Buffer.from(await file.arrayBuffer());
  const contentType = type[String.fromCharCode(bytes[0]) as keyof typeof type];
  await storeIdScan(key, { dealerSlug: "aamotorpdx", creditAppId: made.creditApp.id }, bytes, contentType);
  await prisma.creditApp.update({ where: { id: made.creditApp.id }, data: { idScanKey: key } });
  return { ...made, bytes, key };
}

const users = new Map<string, Awaited<ReturnType<typeof prisma.user.findUniqueOrThrow>>>();
async function signInAs(who: "ours" | "other" | "owner") {
  const email = `${who}@example.com`;
  const row = users.get(email);
  if (row) await prisma.user.upsert({ where: { email }, create: row, update: {} });
  else {
    await saveUser({ email, password: PASSWORD, ...(who === "owner" ? { role: "OWNER" } : { role: "DEALER", dealerSlug: "aamotorpdx" }) });
    users.set(email, await prisma.user.findUniqueOrThrow({ where: { email } }));
  }
  if (who === "other") await prisma.user.update({ where: { email }, data: { dealerSlug: "other" } });
  fakeRequest.cookies.clear();
  expect(await signInFully(email, PASSWORD)).toBe(true);
  return prisma.user.findUniqueOrThrow({ where: { email } });
}

beforeEach(async () => {
  await resetDb();
  fakeRequest.reset();
  bucket.objects.clear();
  bucket.get.mockReset();
  decrypted.mockClear();
  vi.stubEnv("PII_ENCRYPTION_KEY", TEST_KEY);
  vi.stubEnv("ID_SCAN_STORAGE", "");
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
});
afterAll(() => prisma.$disconnect());

describe("whose leads", () => {
  test("a dealer sees only their own, newest first; an owner sees all", async () => {
    const at = (minutes: number) => new Date(Date.now() - minutes * 60_000);
    const old = await makeLead({ createdAt: at(30) });
    const fresh = await makeLead({ createdAt: at(1) });
    const foreign = await makeLead({ dealerSlug: "other", createdAt: at(5) });
    const ids = async (who: Parameters<typeof signInAs>[0]) => (await listLeads(await signInAs(who)))!.leads.map(({ id }) => id);
    expect(await ids("ours")).toEqual([fresh.id, old.id]);
    expect(await ids("other")).toEqual([foreign.id]);
    expect(await ids("owner")).toEqual([fresh.id, foreign.id, old.id]);
  });

  test("a dealer user without a dealership sees nothing", async () => {
    await makeLead();
    const user = { ...(await signInAs("ours")), dealerSlug: null };
    expect((await listLeads(user))!.leads).toEqual([]);
    expect(await getLead(user, (await prisma.lead.findFirstOrThrow()).id)).toBeNull();
  });

  test("50 at a time, and the rest behind a link, also when several came at the same moment", async () => {
    const createdAt = new Date(Date.now() - 60_000);
    for (let i = 0; i < LEADS_PER_PAGE + 3; i++) await makeLead({ createdAt });
    const user = await signInAs("ours");
    const first = (await listLeads(user))!;
    expect(first.leads).toHaveLength(50);
    const second = (await listLeads(user, { before: first.older! }))!;
    expect(second.leads).toHaveLength(3);
    expect(second.older).toBeNull();
    expect(new Set([...first.leads, ...second.leads].map(({ id }) => id)).size).toBe(53);
    const foreign = await makeLead({ dealerSlug: "other" });
    expect(await listLeads(user, { before: foreign.id })).toBeNull();
    expect(await listLeads(user, { before: "nonsense\0" })).toBeNull();
  });

  test("dealer cannot open another dealer's lead: the same 404 as for one that doesn't exist", async () => {
    const { lead } = await makeApplication();
    await signInAs("other");
    for (const id of [lead.id, "c000000000000000000000000", "a\0b", "../x"]) expect(await outcome(() => openLeadPage(id)), id).toBe(404);
    expect(await outcome(() => openPortal(lead.id))).toBe(404);
  });

  test("owner can open any lead", async () => {
    const lead = await makeLead({ dealerSlug: "aamotorpdx" });
    await signInAs("owner");
    expect(await outcome(() => openLeadPage(lead.id))).toBeNull();
  });

  test("pages without a session go to the login; the admin doesn't exist for a dealer", async () => {
    const { lead } = await makeApplication();
    const admin = () => AdminPage();
    const dealerPage = (slug = "aamotorpdx") => AdminDealerPage({ params: Promise.resolve({ slug }), searchParams: Promise.resolve({}) });
    for (const page of [() => openLeadPage(lead.id), () => openPortal(), admin, () => dealerPage()]) {
      expect(await outcome(page)).toMatch(/^\/login\?next=/);
    }
    await signInAs("ours");
    expect(await outcome(admin)).toBe(404);
    expect(await outcome(() => dealerPage())).toBe(404);
    await signInAs("owner");
    expect(await outcome(admin)).toBeNull();
    expect(await outcome(() => dealerPage())).toBeNull();
    expect(await outcome(() => dealerPage("nope"))).toBe(404);
    expect(await outcome(() => openPortal())).toBe("/admin");
  });
});

describe("the 404 page", () => {
  test("leads to what fits whoever is looking", async () => {
    const link = async () => inspect(await NotFound(), { depth: null }).match(/href: '([^']+)'/)?.[1];
    expect(await link()).toBe("/login");
    await signInAs("ours");
    expect(await link()).toBe("/portal");
    await signInAs("owner");
    expect(await link()).toBe("/admin");
  });
});

describe("a held lead", () => {
  const held = { heldReason: "HIDDEN_FIELD", replyStatus: "PENDING", replySentAt: null, adfStatus: "PENDING", dealerAlertStatus: "PENDING" } as const;
  const shown = async (page: Promise<unknown>) => inspect(await page, { depth: null }).replace(/\s+/g, " ");

  test("is in the list, and its page says why and what to do instead of showing steps", async () => {
    const { id } = await makeLead(held);
    const normal = await makeLead();
    await signInAs("ours");
    expect(await shown(openPortal())).toContain(id);
    const page = await shown(openLeadPage(id));
    for (const text of ["A part of the form that people can't see was filled in", "contact the shopper yourself and enter the lead in DealerCenter"]) expect(page).toContain(text);
    expect(page).not.toContain("What happened");
    const other = await shown(openLeadPage(normal.id));
    expect(other).toContain("What happened");
    expect(other).not.toMatch(/\bheld\b/i);
  });

  test("stays hidden from other dealers", async () => {
    const { id } = await makeLead(held);
    await signInAs("other");
    expect(await outcome(() => openLeadPage(id))).toBe(404);
  });
});

describe("credit application", () => {
  test("opening the lead page decrypts nothing, logs nothing and holds none of the details", async () => {
    const { lead } = await withScan(scans.jpeg());
    await signInAs("ours");
    const page = inspect(await openLeadPage(lead.id), { depth: null, maxStringLength: null });
    expect(page).toContain("testy@example.com");
    expect(leaks(page)).toEqual([]);
    expect(page).not.toContain((await prisma.creditApp.findFirstOrThrow()).encrypted);
    expect(decrypted).not.toHaveBeenCalled();
    expect(bucket.get).not.toHaveBeenCalled();
    expect(await accesses()).toEqual([]);
  });

  test("viewing credit app writes access row, each time", async () => {
    const { lead, creditApp, details } = await makeApplication();
    const user = await signInAs("ours");
    const { ssn, ...rest } = details;
    expect(await viewCreditApp(lead.id)).toEqual({ state: "open", details: { ...rest, ssnLast4: ssn.slice(-4) } });
    expect(await accesses()).toEqual([{ id: expect.any(String), creditAppId: creditApp.id, userId: user.id, part: "DETAILS", at: expect.any(Date) }]);
    await viewCreditApp(lead.id);
    expect(await accesses()).toHaveLength(2);
  });

  test("the whole Social Security number is opened by itself, and that is written down", async () => {
    const { lead, details } = await makeApplication();
    await signInAs("ours");
    expect(JSON.stringify(await viewCreditApp(lead.id))).not.toContain(details.ssn);
    expect(await viewSsn(lead.id)).toEqual({ state: "open", ssn: details.ssn });
    expect((await accesses()).map(({ part }) => part)).toEqual(["DETAILS", "SSN"]);
    await withoutAccessLog(async () => void (await consoleOf(async () => expect(await viewSsn(lead.id)).toEqual({ state: "failed" }))));
    await signInAs("other");
    expect(await viewSsn(lead.id)).toEqual({ state: "missing" });
    await logout();
    expect(await viewSsn(lead.id)).toEqual({ state: "signed-out" });
    expect(await accesses()).toHaveLength(2);
  });

  test("the lead says who opened what, latest first, and that there were more", async () => {
    const { lead } = await makeApplication();
    const owner = await signInAs("owner");
    await viewCreditApp(lead.id);
    const user = await signInAs("ours");
    for (let i = 0; i < 10; i++) await viewSsn(lead.id);
    const { application } = (await getLead(user, lead.id))!;
    expect(application!.openings).toHaveLength(10);
    expect(application!.openings[0]).toMatchObject({ part: "SSN", user: { email: user.email } });
    expect(application!.allOpenings).toBe(11);
    expect(JSON.stringify(application)).not.toContain(owner.email); // the earliest one
  });

  test("the row is written before anything is decrypted, and without it nothing is shown", async () => {
    const { lead } = await withScan(scans.jpeg());
    await signInAs("ours");
    const rows: Promise<number>[] = [];
    decrypted.mockImplementation(() => void rows.push(prisma.creditAppAccess.count()));
    await viewCreditApp(lead.id);
    expect(await rows[0]).toBe(1);
    decrypted.mockReset();
    bucket.get.mockReset();

    await withoutAccessLog(async () => {
      const output = await consoleOf(async () => {
        expect(await viewCreditApp(lead.id)).toEqual({ state: "failed" });
        const response = await askForScan(lead.id);
        expect(response.status).toBe(503);
        expect(await response.json()).toEqual({ state: "failed" });
      });
      expect(leaks(output)).toEqual([]);
    });
    expect(decrypted).not.toHaveBeenCalled();
    expect(bucket.get).not.toHaveBeenCalled();
  });

  test("called directly, without a session or as another dealer, the action and the route open nothing", async () => {
    const { lead } = await withScan(scans.jpeg());
    expect(await viewCreditApp(lead.id)).toEqual({ state: "signed-out" });
    expect((await askForScan(lead.id)).status).toBe(401);

    await signInAs("other");
    for (const id of [lead.id, "c000000000000000000000000", "a\0b", undefined, { contains: "" }] as string[]) {
      expect(await viewCreditApp(id)).toEqual({ state: "missing" });
      const response = await askForScan(id);
      expect([response.status, await response.json()]).toEqual([404, { state: "missing" }]);
    }

    await signInAs("ours");
    await logout();
    expect(await viewCreditApp(lead.id)).toEqual({ state: "signed-out" });

    await signInAs("ours");
    fakeRequest.headers.delete("x-platform-path"); // posted to a dealer's site
    expect(await viewCreditApp(lead.id)).toEqual({ state: "signed-out" });
    expect((await askForScan(lead.id)).status).toBe(401);
    expect(decrypted).not.toHaveBeenCalled();
    expect(await accesses()).toEqual([]);
  });

  test("a lead without an application has none to open", async () => {
    const lead = await makeLead();
    await signInAs("ours");
    expect(await viewCreditApp(lead.id)).toEqual({ state: "missing" });
    expect((await askForScan(lead.id)).status).toBe(404);
  });

  test("after 90 days it says deleted, also while the scan still waits to be deleted, and neither opens", async () => {
    const purged = await makeApplication({ app: { encrypted: "", purgedAt: new Date() } });
    const waiting = await withScan(scans.jpeg());
    await prisma.creditApp.update({ where: { id: waiting.creditApp.id }, data: { encrypted: "" } });
    await signInAs("ours");
    for (const [{ lead }, scan] of [[purged, "none"], [waiting, "deleting"]] as const) {
      expect(await viewCreditApp(lead.id)).toEqual({ state: "deleted" });
      const response = await askForScan(lead.id);
      expect([response.status, await response.json()]).toEqual([410, { state: "deleted" }]);
      const user = await signInAs("ours");
      expect((await getLead(user, lead.id))!.application).toMatchObject({ state: "deleted", scan });
    }
    expect(bucket.get).not.toHaveBeenCalled();
    expect(await accesses()).toEqual([]);
  });

  test("from the moment its 90 days are over nothing opens, even if the purge never ran", async () => {
    const { lead, creditApp } = await withScan(scans.jpeg());
    const user = await signInAs("ours");
    const state = async () => [(await viewCreditApp(lead.id)).state, (await askForScan(lead.id)).status];
    const shown = async () => (await getLead(user, lead.id))!.application!.state;
    const end = Date.now() + 60 * 60 * 1000;
    await prisma.creditApp.update({ where: { id: creditApp.id }, data: { purgeAfter: new Date(end) } });
    vi.useFakeTimers({ toFake: ["Date"], now: end - 1 });
    expect(await state()).toEqual(["open", 200]);
    expect(await accesses()).toHaveLength(2);
    expect(await shown()).toBe("stored");
    decrypted.mockClear();
    bucket.get.mockClear();
    for (const now of [end, end + 1, end + 40 * 24 * 60 * 60 * 1000]) {
      vi.setSystemTime(now);
      fakeRequest.cookies.clear();
      await signInAs("ours");
      expect(await state()).toEqual(["deleted", 410]);
      expect(await shown()).toBe("expired");
      const page = inspect(await openLeadPage(lead.id), { depth: null });
      expect(page).toContain("is being deleted");
      expect(page).not.toContain("Stored encrypted until");
    }
    expect(decrypted).not.toHaveBeenCalled();
    expect(bucket.get).not.toHaveBeenCalled();
    expect(await accesses()).toHaveLength(2);
  });

  test("details that can't be decrypted say so, and the reason never holds any of them", async () => {
    const { lead } = await makeApplication();
    await signInAs("ours");
    vi.stubEnv("PII_ENCRYPTION_KEY", Buffer.alloc(32, 7).toString("base64"));
    const output = await consoleOf(async () => expect(await viewCreditApp(lead.id)).toEqual({ state: "unreadable" }));
    expect(output).toContain("code");
    expect(leaks(output)).toEqual([]);
    expect(await accesses()).toHaveLength(1);
    vi.stubEnv("PII_ENCRYPTION_KEY", "");
    await consoleOf(async () => expect(await viewCreditApp(lead.id)).toEqual({ state: "unreadable" }));
  });
});

describe("what only the owner can do", () => {
  const actions = () => prisma.ownerAction.findMany();
  const runPurge = async () => {
    vi.stubEnv("CRON_SECRET", "s3cret-value");
    const { NextRequest } = await import("next/server");
    return purge(new NextRequest("http://cron.example.com/", { headers: { authorization: "Bearer s3cret-value" } }));
  };

  test("a dealer, or nobody, deletes and resets nothing", async () => {
    const { lead } = await withScan(scans.jpeg());
    const { id } = await signInAs("ours");
    const tryAll = async () => {
      for (const act of [() => deleteApplicationEarly(lead.id), () => deleteLead(lead.id), () => resetDealersSecondStep(id)]) {
        expect(await act()).toEqual({ problem: expect.stringContaining("aren't signed in") });
      }
    };
    await tryAll();
    await logout();
    await tryAll();
    expect(await prisma.creditApp.findFirstOrThrow()).toMatchObject({ encrypted: expect.stringMatching(/./), idScanKey: expect.any(String) });
    expect((await prisma.user.findUniqueOrThrow({ where: { id } })).totpSetUpAt).not.toBeNull();
    expect(await actions()).toEqual([]);
  });

  test("deletes an application with its scan: the lead and the record of openings stay", async () => {
    const { lead, creditApp } = await withScan(scans.jpeg());
    const owner = await signInAs("owner");
    await viewCreditApp(lead.id);
    expect(await outcome(() => deleteApplicationEarly(lead.id))).toBe(`/portal/leads/${lead.id}`);
    expect(await prisma.creditApp.findUniqueOrThrow({ where: { id: creditApp.id } })).toMatchObject({
      encrypted: "", idScanKey: null, purgedAt: expect.any(Date), deletedEarlyAt: expect.any(Date),
    });
    expect(bucket.objects.size).toBe(0);
    expect((await prisma.lead.findUniqueOrThrow({ where: { id: lead.id } })).idempotencyKey).toBe(`purged:${lead.id}`);
    expect(await accesses()).toHaveLength(1);
    expect(await actions()).toEqual([
      { id: expect.any(String), kind: "DELETED_APPLICATION", byUserId: owner.id, dealerSlug: "aamotorpdx", leadId: lead.id, targetUserId: null, websiteState: null, at: expect.any(Date) },
    ]);
    expect(inspect(await openLeadPage(lead.id), { depth: null })).toContain("before the 90 days were over");
    expect(await viewCreditApp(lead.id)).toEqual({ state: "deleted" });
    expect(await deleteApplicationEarly(lead.id)).toEqual({ problem: expect.stringContaining("nothing to delete") });
    expect(await actions()).toHaveLength(1);
  });

  test("deletes a lead with everything, and the log doesn't say whose it was", async () => {
    const { lead } = await withScan(scans.jpeg());
    await signInAs("owner");
    await viewCreditApp(lead.id);
    expect(await outcome(() => deleteLead(lead.id))).toBe("/admin/dealers/aamotorpdx");
    expect(await prisma.lead.count()).toBe(0);
    expect(bucket.objects.size).toBe(0);
    expect(await accesses()).toHaveLength(1);
    expect(JSON.stringify([await actions(), await prisma.creditApp.findMany()])).not.toMatch(/testy|mcsample/i);
    const plain = await makeLead();
    expect(await outcome(() => deleteLead(plain.id))).toBe("/admin/dealers/aamotorpdx");
    expect(await deleteLead(plain.id)).toEqual({ problem: expect.stringContaining("nothing to delete") });
  });

  test("a scan that can't be deleted now goes with the next purge, also when its lead is gone", async () => {
    const { lead } = await withScan(scans.jpeg());
    await signInAs("owner");
    const down = vi.spyOn(bucket.objects, "delete").mockImplementationOnce(() => {
      throw Object.assign(new Error("down"), { code: "ETIMEDOUT" });
    });
    const output = await consoleOf(async () => expect(await outcome(() => deleteLead(lead.id))).toBe("/admin/dealers/aamotorpdx"));
    expect(output).toContain("ETIMEDOUT");
    down.mockRestore();
    expect(bucket.objects.size).toBe(1);
    expect((await runPurge()).status).toBe(200);
    expect(bucket.objects.size).toBe(0);
  });

  test("resets a dealer's second step, but never an owner's", async () => {
    const dealer = await signInAs("ours");
    const owner = await signInAs("owner");
    expect(await outcome(() => resetDealersSecondStep(dealer.id))).toBe("/admin/dealers/aamotorpdx");
    expect(await prisma.user.findUniqueOrThrow({ where: { id: dealer.id } })).toMatchObject({ totpSecret: null, totpSetUpAt: null });
    expect(await actions()).toMatchObject([{ kind: "RESET_SECOND_STEP", byUserId: owner.id, targetUserId: dealer.id, leadId: null }]);
    for (const id of [owner.id, "nobody", undefined, { contains: "" }] as string[]) {
      expect(await resetDealersSecondStep(id)).toEqual({ problem: expect.any(String) });
    }
    expect((await prisma.user.findUniqueOrThrow({ where: { id: owner.id } })).totpSetUpAt).not.toBeNull();
  });
});

describe("the switch of a dealer's website", () => {
  const SLUG = "aamotorpdx";
  const actions = () => prisma.ownerAction.findMany({ orderBy: { at: "asc" } });
  const accounts = () => prisma.dealerAccount.findMany();
  const pageText = async () => renderToStaticMarkup(await AdminDealerPage({ params: Promise.resolve({ slug: SLUG }), searchParams: Promise.resolve({}) }));
  beforeEach(() => void vi.mocked(revalidatePath).mockClear());

  test("the owner sets a state", async () => {
    const owner = await signInAs("owner");
    const states = ["PAUSED", "PAYMENT_DUE", "ACTIVE"] as const;
    for (const [i, websiteState] of states.entries()) {
      const before = new Date();
      expect(await setWebsiteState(SLUG, websiteState)).toEqual({});
      const [{ since }, ...others] = await accounts();
      expect(await accounts()).toEqual([{ dealerSlug: SLUG, websiteState, since }]);
      expect(others).toEqual([]);
      expect(since.getTime()).toBeGreaterThanOrEqual(before.getTime());
      expect(since.getTime()).toBeLessThanOrEqual(Date.now());
      const all = await actions();
      expect(all).toHaveLength(i + 1);
      expect(all[i]).toEqual({ id: expect.any(String), kind: "SET_WEBSITE_STATE", byUserId: owner.id, dealerSlug: SLUG, leadId: null, targetUserId: null, websiteState, at: since });
      // The page is made anew with the answer.
      expect(revalidatePath).toHaveBeenCalledTimes(i + 1);
      expect(revalidatePath).toHaveBeenLastCalledWith(`/admin/dealers/${SLUG}`);
    }
  });

  test("the same state again changes nothing", async () => {
    await signInAs("owner");
    expect(await setWebsiteState(SLUG, "ACTIVE")).toEqual({});
    expect([await accounts(), await actions()]).toEqual([[], []]);
    // A double press.
    expect(await Promise.all([setWebsiteState(SLUG, "PAUSED"), setWebsiteState(SLUG, "PAUSED")])).toEqual([{}, {}]);
    const first = await accounts();
    expect(await setWebsiteState(SLUG, "PAUSED")).toEqual({});
    expect(await accounts()).toEqual(first);
    expect(await actions()).toHaveLength(1);
    // Whoever pressed on an old page sees how it is now.
    expect(revalidatePath).toHaveBeenCalledTimes(4);
  });

  test("a dealer, or somebody signed out, can't", async () => {
    const refused = { problem: "You aren't signed in any more. Load the page again." };
    await signInAs("ours");
    for (const state of ["ACTIVE", "PAYMENT_DUE", "PAUSED"] as const) expect(await setWebsiteState(SLUG, state)).toEqual(refused);
    await logout();
    expect(await setWebsiteState(SLUG, "PAUSED")).toEqual(refused);
    expect([await accounts(), await actions()]).toEqual([[], []]);
    expect(revalidatePath).not.toHaveBeenCalled();
  });

  test("an unknown dealer or a made-up state is refused", async () => {
    await signInAs("owner");
    const refused = { problem: "That can't be set. Load the page again." };
    for (const slug of ["other", "", "AAMOTORPDX", "__proto__", undefined, null, [SLUG], { contains: "" }] as string[]) {
      expect(await setWebsiteState(slug, "PAUSED"), String(slug)).toEqual(refused);
    }
    for (const state of ["CLOSED", "paused", "toString", "", undefined, null, ["PAUSED"], { set: "PAUSED" }] as unknown as "PAUSED"[]) {
      expect(await setWebsiteState(SLUG, state), String(state)).toEqual(refused);
    }
    expect([await accounts(), await actions()]).toEqual([[], []]);
    expect(revalidatePath).not.toHaveBeenCalled();
  });

  test("the state and its line in OwnerAction are written together or not at all", async () => {
    await signInAs("owner");
    await setWebsiteState(SLUG, "PAYMENT_DUE");
    const before = [await accounts(), await actions()];
    await prisma.$executeRawUnsafe(`ALTER TABLE "OwnerAction" ADD CONSTRAINT refuse_all CHECK (false) NOT VALID`);
    try {
      const output = await consoleOf(async () => expect(await setWebsiteState(SLUG, "PAUSED")).toEqual({ problem: "That didn't work. Please try again in a minute." }));
      expect(output).toContain("Owner's action failed");
    } finally {
      await prisma.$executeRawUnsafe(`ALTER TABLE "OwnerAction" DROP CONSTRAINT refuse_all`);
    }
    expect([await accounts(), await actions()]).toEqual(before);
  });

  test("while another owner's change goes on for too long, nothing is changed and the owner is told", async () => {
    await signInAs("owner");
    vi.mocked(takeLock).mockResolvedValueOnce(false);
    expect(await setWebsiteState(SLUG, "PAUSED")).toEqual({ problem: "That didn't work. Please try again in a minute." });
    expect(vi.mocked(takeLock)).toHaveBeenLastCalledWith(expect.anything(), `website-state:${SLUG}`, expect.any(Number));
    expect([await accounts(), await actions()]).toEqual([[], []]);
    expect(revalidatePath).not.toHaveBeenCalled();
  });

  const offers = async () => {
    const page = await pageText();
    const part = page.slice(page.indexOf(">Website</h2>"), page.indexOf(">Leads</h2>"));
    return { part, buttons: [...part.matchAll(/<button[^>]*>([^<]*)/g)].map(([, words]) => words) };
  };

  test("the dealer's page says the state and since when, and offers the other two", async () => {
    await signInAs("owner");
    const active = await offers();
    expect(active.buttons).toEqual(["Set to payment due", "Pause website"]);
    expect(active.part).toContain("Active");
    expect(active.part).not.toMatch(/since|up to a minute/i);
    await setWebsiteState(SLUG, "PAUSED");
    const paused = await offers();
    expect(paused.buttons).toEqual(["Turn back on", "Set to payment due"]);
    expect(paused.part).toMatch(/Paused.*Since today, \d+:\d\d [AP]M.*This can take up to a minute\./);
    // Only after a change.
    await prisma.dealerAccount.updateMany({ data: { since: new Date(Date.now() - 61_000) } });
    expect((await offers()).part).not.toContain("up to a minute");
    await setWebsiteState(SLUG, "PAYMENT_DUE");
    const due = await offers();
    expect(due.buttons).toEqual(["Set to active", "Pause website"]);
    expect(due.part).toMatch(/Payment due.*Since today/);
  });

  const row = async () => renderToStaticMarkup(await AdminPage()).match(/<th scope="row".*?<\/th>/)![0].replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();

  test("the owner's list says it beside the dealer's name, unless the website is active", async () => {
    await signInAs("owner");
    expect(await row()).toBe("A&amp;A MOTOR PDX");
    for (const [state, words] of [["PAYMENT_DUE", "Payment due"], ["PAUSED", "Paused"]] as const) {
      await setWebsiteState(SLUG, state);
      expect(await row()).toBe(`A&amp;A MOTOR PDX ${words}`);
    }
    await setWebsiteState(SLUG, "ACTIVE");
    expect(await row()).toBe("A&amp;A MOTOR PDX");
  });

  test("if only the state can't be read, the owner's pages open, say so, and offer every button", async () => {
    await signInAs("owner");
    await setWebsiteState(SLUG, "PAUSED");
    await withoutAccounts(async () => {
      const output = await consoleOf(async () => {
        const { part, buttons } = await offers();
        expect(part).toContain("Not known");
        expect(part).not.toMatch(/Active|Paused|Since/);
        expect(buttons).toEqual(["Set to active", "Set to payment due", "Pause website"]);
        expect(await row()).toBe("A&amp;A MOTOR PDX Not known");
      });
      expect(output.match(/code: '\w+'/g)).toEqual(["code: 'P2021'", "code: 'P2021'"]);
    });
    expect((await offers()).part).toContain("Paused");
  });
});

describe("the notice on the dealer's pages", () => {
  const CONTACT = "help@platform.example.com or (503) 555-0100";
  const set = (websiteState: "ACTIVE" | "PAYMENT_DUE" | "PAUSED", dealerSlug = "aamotorpdx") =>
    prisma.dealerAccount.upsert({ where: { dealerSlug }, create: { dealerSlug, websiteState }, update: { websiteState } });
  /** The words of a page, as the browser shows them. Unlike renderToStaticMarkup, this waits for what a part of the page asks the database. */
  const wordsOf = async (page: ReactNode) =>
    (await text((await prerenderToNodeStream(page)).prelude))
      .replace(/<!-- -->/g, "").replace(/<[^>]+>/g, " ").replace(/&#x27;/g, "'").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&").replace(/\s+/g, " ");
  /** Every page of the dealer's portal. */
  const pages = async (leadId: string) => ({ list: await wordsOf(await openPortal()), lead: await wordsOf(await openLeadPage(leadId)) });
  const ANY_NOTICE = /payment|paused|please contact us/i;
  beforeEach(() => void vi.stubEnv("PLATFORM_CONTACT", CONTACT));

  test.each([
    ["PAYMENT_DUE", "Payment due Your payment is late.", (us: string) => `Please ${us} to keep your website on.`],
    ["PAUSED", "Paused Your website is paused.", (us: string) => `Shoppers can't see it, and no new leads come in. Please ${us} to turn it back on.`],
  ] as const)("%s: on every page, above everything else on it, with whom to contact", async (state, what, todo) => {
    const { id } = await makeLead();
    await signInAs("ours");
    await set(state);
    for (const [contact, us] of [[CONTACT, `contact us at ${CONTACT}`], [" Sam <sam@x.example> & Co ", "contact us at Sam <sam@x.example> & Co"], ["", "contact us"], [" \t ", "contact us"], [undefined, "contact us"]] as const) {
      vi.stubEnv("PLATFORM_CONTACT", contact);
      const { list, lead } = await pages(id);
      expect(list).toContain(`Log out ${what} ${todo(us)} Leads `);
      expect(lead).toContain(`Log out ${what} ${todo(us)} Leads `);
      expect(lead).toContain("Testy McSample");
    }
  });

  test("none while the website is active, whatever another dealer's is", async () => {
    const { id } = await makeLead();
    await signInAs("ours");
    await set("PAUSED", "other");
    for (const change of [async () => {}, () => set("ACTIVE")]) {
      await change();
      for (const words of Object.values(await pages(id))) expect(words).not.toMatch(ANY_NOTICE);
    }
  });

  test("an owner never sees it", async () => {
    const { id } = await makeLead();
    await signInAs("owner");
    for (const state of ["PAYMENT_DUE", "PAUSED"] as const) {
      await set(state);
      expect(await wordsOf(await openLeadPage(id))).not.toMatch(ANY_NOTICE);
      for (const page of [await AdminPage(), await AdminDealerPage({ params: Promise.resolve({ slug: "aamotorpdx" }), searchParams: Promise.resolve({}) })]) {
        expect(await wordsOf(page)).not.toMatch(/your payment|your website|please contact us/i);
      }
    }
  });

  test("a state that can't be read keeps nobody from their leads", async () => {
    const { id } = await makeLead();
    await signInAs("ours");
    await set("PAUSED");
    await withoutAccounts(async () => {
      const output = await consoleOf(async () => {
        const { list, lead } = await pages(id);
        for (const words of [list, lead]) {
          expect(words).toContain("Testy McSample");
          expect(words).not.toMatch(ANY_NOTICE);
        }
      });
      expect(output.split("\n")).toEqual(["'Website state not read'", "{ code: 'P2021' }", "'Website state not read'", "{ code: 'P2021' }"]);
    });
  });

  test("a paused dealer still opens the leads and credit applications they had, and each opening is still logged", async () => {
    const { lead, details, bytes } = await withScan(scans.jpeg());
    const user = await signInAs("ours");
    await set("PAUSED");
    const { list, lead: page } = await pages(lead.id);
    expect(list).toContain("Testy McSample");
    expect(page).toContain("View credit application");
    expect(await viewCreditApp(lead.id)).toMatchObject({ state: "open", details: { ssnLast4: details.ssn.slice(-4) } });
    expect(await viewSsn(lead.id)).toEqual({ state: "open", ssn: details.ssn });
    expect(Buffer.from(await (await askForScan(lead.id)).arrayBuffer()).equals(bytes)).toBe(true);
    expect(await accesses()).toMatchObject(["DETAILS", "SSN", "ID_SCAN"].map((part) => ({ part, userId: user.id })));
  });
});

describe("ID scan route", () => {
  test.each([
    ["jpeg", "image/jpeg", 'inline; filename="id-scan.jpg"'],
    ["png", "image/png", 'inline; filename="id-scan.png"'],
    ["pdf", "application/pdf", 'attachment; filename="id-scan.pdf"'],
    ["heic", "image/heic", 'attachment; filename="id-scan.heic"'],
  ] as const)("serves a %s safely and logs it", async (name, type, disposition) => {
    const { lead, creditApp, bytes } = await withScan(scans[name]());
    const user = await signInAs("ours");
    const response = await askForScan(lead.id);
    expect(response.status).toBe(200);
    expect(Buffer.from(await response.arrayBuffer()).equals(bytes)).toBe(true);
    expect(bytes.toString("latin1")).toContain(SCAN_MARK);
    expect(Object.fromEntries(response.headers)).toMatchObject({
      "content-type": type,
      "content-disposition": disposition,
      "x-content-type-options": "nosniff",
      "cache-control": "private, no-store",
      "content-security-policy": "default-src 'none'; frame-ancestors 'none'; sandbox",
    });
    expect(await accesses()).toMatchObject([{ creditAppId: creditApp.id, userId: user.id, part: "ID_SCAN" }]);
  });

  test("only by POST, and only from our own pages", async () => {
    const { lead } = await withScan(scans.jpeg());
    await signInAs("ours");
    expect((await askForScan(lead.id, { origin: "https://evil.example" })).status).toBe(403);
    expect((await askForScan(lead.id, {})).status).toBe(403);
    expect(await accesses()).toEqual([]);
    expect(Object.keys(await import("@/app/(platform)/portal/leads/[id]/id-scan/route"))).not.toContain("GET");
  });

  test("storage that is down, a changed file and an application without a scan are told apart", async () => {
    const { lead, key } = await withScan(scans.jpeg());
    const plain = await makeApplication();
    await signInAs("ours");
    const answer = async (id: string) => {
      const response = await askForScan(id);
      return [response.status, await response.json()];
    };
    const output = await consoleOf(async () => {
      bucket.get.mockRejectedValueOnce(Object.assign(new Error(`${SCAN_MARK} could not be read`), { name: "TimeoutError" }));
      expect(await answer(lead.id)).toEqual([503, { state: "unavailable" }]);
      bucket.objects.set(key, Buffer.from(`${SCAN_MARK} and more than forty bytes of it, changed`).toString("base64"));
      expect(await answer(lead.id)).toEqual([500, { state: "unreadable" }]);
      expect(await answer(plain.lead.id)).toEqual([404, { state: "missing" }]);
    });
    expect(output).toContain("TimeoutError");
    expect(leaks(output)).toEqual([]);
  });
});
