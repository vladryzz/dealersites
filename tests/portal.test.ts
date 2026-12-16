import { inspect } from "node:util";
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
      decrypted();
      return crypto.decryptPII(...args);
    },
  };
});

const { login, logout } = await import("@/auth/session");
const { saveUser } = await import("@/auth/users");
const { getLead, LEADS_PER_PAGE, listLeads } = await import("@/portal/leads");
const { viewCreditApp } = await import("@/credit/view");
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
  expect((await login(email, PASSWORD)).ok).toBe(true);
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
    expect(await viewCreditApp(lead.id)).toEqual({ state: "open", details });
    expect(await accesses()).toEqual([{ id: expect.any(String), creditAppId: creditApp.id, userId: user.id, part: "DETAILS", at: expect.any(Date) }]);
    await viewCreditApp(lead.id);
    expect(await accesses()).toHaveLength(2);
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
