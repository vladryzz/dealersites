import { inspect } from "node:util";
import { renderToStaticMarkup } from "react-dom/server";
import { afterAll, afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { ImportStatus } from "@/components/portal/ImportStatus";
import { ImportTable } from "@/components/portal/ImportTable";
import { prisma } from "@/db/client";
import { getDealer } from "@/dealers";
import { dealerOverview, leadFigures } from "@/portal/figures";
import { importState } from "@/watch/attention";
import { formatTime } from "@/portal/format";
import { stepStates, type StepLead } from "@/portal/status";
import { resetDb } from "./helpers/db";
import { makeApplication, makeLead } from "./helpers/leads";
import { TEST_KEY } from "./helpers/credit";
import { fakeRequest } from "./helpers/request";

vi.mock("next/headers", async () => (await import("./helpers/request")).nextHeaders());
vi.mock("@/auth/session", async (original) => ({
  ...(await original<typeof import("@/auth/session")>()),
  requireUser: async () => ({ id: "u", email: "sam@example.com", role: "OWNER", dealerSlug: null }),
}));
const { default: AdminPage } = await import("@/app/(platform)/admin/page");

const NOW = new Date("2026-12-15T20:00:00Z");
const ago = (seconds: number) => new Date(NOW.getTime() - seconds * 1000);
const lead = (age: number, extra: Partial<StepLead> = {}): StepLead => ({
  createdAt: ago(age), adfStatus: "SENT", adfUnclear: false, adfProblem: null, heldReason: null, ...extra,
});

describe("lead figures", () => {
  test("none is 0", () => {
    expect(leadFigures([])).toEqual({ leads: 0, heldLeads: 0, failedSteps: 0 });
  });

  test("held leads are counted, and say nothing about failures", () => {
    const held = { heldReason: "TOO_FAST", adfStatus: "FAILED" } as const;
    expect(leadFigures([lead(3600), lead(3600, held), lead(3600, held)])).toEqual({ leads: 3, heldLeads: 2, failedSteps: 0 });
  });

  test("a lead that never went out or came back is a failure, once", () => {
    const leads = [lead(9000), lead(9000, { adfStatus: "FAILED" }), lead(9000, { adfProblem: "BOUNCED" }), lead(9000, { adfStatus: "FAILED", adfProblem: "COMPLAINED" })];
    expect(leadFigures(leads)).toEqual({ leads: 4, heldLeads: 0, failedSteps: 3 });
  });
});

describe("import state", () => {
  const run = (hours: number, ok = true) => ({ startedAt: ago(hours * 3600), ok, fileChangedAt: null });
  test("failed, overdue and missing imports are told apart from good ones", () => {
    expect(importState(null, NOW)).toBe("never");
    expect(importState(run(2.9), NOW)).toBe("ok");
    expect(importState(run(3.4), NOW)).toBe("ok"); // the next one may be a little late
    expect(importState(run(3.6), NOW)).toBe("overdue");
    expect(importState(run(1, false), NOW)).toBe("failed");
    expect(importState(run(9, false), NOW)).toBe("overdue");
  });
  test("a file that had stopped changing 26 hours before the import is old, whatever the time is now", () => {
    const withFile = (hoursBefore: number, at = 1, ok = true) => ({ ...run(at, ok), fileChangedAt: ago((at + hoursBefore) * 3600) });
    expect(importState(withFile(25.9), NOW)).toBe("ok");
    expect(importState(withFile(25.9, 3.4), NOW)).toBe("ok"); // a newer one may be there by now
    expect(importState(withFile(26), NOW)).toBe("old-file");
    expect(importState(withFile(90, 1, false), NOW)).toBe("failed");
    expect(importState(withFile(90, 9), NOW)).toBe("overdue");
  });
  test("an old file is shown with its time", () => {
    const overview = { dealer: getDealer("aamotorpdx"), importState: "old-file" as const, importGaps: null, skippedRows: [], lastImport: NOW, lastGoodImport: NOW, lastFile: ago(30 * 3600) };
    const shown = renderToStaticMarkup(ImportStatus({ overview, now: NOW }));
    expect(shown).toContain("Old file");
    expect(shown).toContain("file: Yesterday, 6:00 AM");
    expect(shown).not.toContain("Last good one");
  });
  test("a file with gaps is marked, and the list of imports names the skipped rows", () => {
    const skippedRows = [
      { line: 5, reason: "14 cells instead of 15", vin: "TESTVIN1", car: "2019 Chevrolet Express 2500" },
      ...[7, 8, 9, 10].map((line) => ({ line, reason: "missing VIN", vin: null })),
    ];
    const gaps = { isSerious: false, cars: 20, skipped: 1, noPrice: 2, noMileage: 0, noPhoto: 0, waiting: 2 };
    const overview = { dealer: getDealer("aamotorpdx"), importState: "ok" as const, importGaps: gaps, skippedRows, lastImport: NOW, lastGoodImport: NOW, lastFile: null };
    const status = renderToStaticMarkup(ImportStatus({ overview, now: NOW }));
    expect(status).toContain("Check this");
    expect(status).toContain("20 cars: 1 more was skipped and 2 have no price that we can use");
    for (const part of ["Line 5: 14 cells instead of 15 (2019 Chevrolet Express 2500, TESTVIN1)", "Line 8", "and 2 more"]) expect(status).toContain(part);
    expect(status).not.toContain("Line 9");
    expect(status).toContain("2 cars that the file doesn&#x27;t have stay listed without a price for up to 48 hours, because a skipped row may be theirs.");
    expect(renderToStaticMarkup(ImportStatus({ overview: { ...overview, importGaps: null, skippedRows: [] }, now: NOW }))).toContain("Worked");
    const failed = renderToStaticMarkup(ImportStatus({ overview: { ...overview, importState: "failed", importGaps: null }, now: NOW }));
    for (const part of ["Failed", "Line 5: 14 cells"]) expect(failed).toContain(part);
    const run = {
      id: "r", dealerSlug: "aamotorpdx", startedAt: NOW, finishedAt: NOW, fileChangedAt: null, ok: true, rows: 20, added: 0, updated: 0, sold: 0, error: null,
      skipped: 1, skippedRows: [{ line: 5, reason: "invalid year", vin: "TESTVIN1" }], noPrice: 2, noMileage: 0, noPhoto: 0, waiting: 1,
    };
    const table = renderToStaticMarkup(ImportTable({ runs: [run], timeZone: "America/Los_Angeles", now: NOW }));
    for (const part of ["1 row was skipped", "Line 5: invalid year (TESTVIN1)", "Cars 2 without a price", "1 car that the file doesn&#x27;t have stays listed"]) expect(table).toContain(part);
    const rejected = renderToStaticMarkup(ImportTable({ runs: [{ ...run, ok: false, error: "Feed has no usable rows" }], timeZone: "America/Los_Angeles", now: NOW }));
    for (const part of ["Failed", "Feed has no usable rows", "Line 5: invalid year (TESTVIN1)"]) expect(rejected).toContain(part);
  });
});

describe("dealer overview", () => {
  beforeEach(() => resetDb());
  afterAll(() => prisma.$disconnect());

  test("counts the last 30 days of each dealer, with the last run and the last good one", async () => {
    const now = new Date();
    const day = 24 * 60 * 60 * 1000;
    await makeLead({ createdAt: new Date(now.getTime() - 29 * day) });
    await makeLead({ createdAt: new Date(now.getTime() - 31 * day), adfStatus: "FAILED" });
    await makeLead({ dealerSlug: "other", adfStatus: "FAILED" });
    const runs = { dealerSlug: "aamotorpdx", rows: 1, added: 0, updated: 0, sold: 0 };
    const good = new Date(now.getTime() - 7 * 60 * 60 * 1000);
    await prisma.importRun.create({ data: { ...runs, ok: true, startedAt: good } });
    await prisma.importRun.create({ data: { ...runs, ok: false, startedAt: new Date(now.getTime() - 60 * 60 * 1000) } });
    const [ours] = await dealerOverview(now);
    expect(ours).toMatchObject({ leads: 1, failedSteps: 0, importState: "failed", lastGoodImport: good });
    expect(ours.dealer.slug).toBe("aamotorpdx");
  });
});

describe("what needs attention", () => {
  const MINUTE = 60_000;
  const HOUR = 60 * MINUTE;
  const DAY = 24 * HOUR;
  const before = (ms: number) => new Date(Date.now() - ms);
  const headline = async () => /[^']*(?:attention|running fine)/.exec(inspect(await AdminPage(), { depth: null }).replace(/\s+/g, " "))![0];
  const ours = async () => (await dealerOverview())[0];
  beforeEach(async () => {
    vi.stubEnv("PII_ENCRYPTION_KEY", TEST_KEY);
    await resetDb();
    fakeRequest.reset();
    await prisma.importRun.create({ data: { dealerSlug: "aamotorpdx", ok: true, rows: 1, added: 0, updated: 0, sold: 0 } });
    await prisma.jobRun.createMany({ data: ["retry-leads", "import-inventory", "purge-pii"].map((name) => ({ name, lastSuccessAt: new Date() })) });
  });
  afterEach(() => vi.unstubAllEnvs());

  test("nothing, when imports work and leads are handled", async () => {
    await makeLead();
    await makeLead({ createdAt: before(2.5 * MINUTE), adfStatus: "PENDING" }); // may be the retry
    // The purge runs once a day, and one run may start later or take longer than the last.
    await makeApplication({ app: { purgeAfter: before(25.9 * HOUR) } });
    await prisma.idScanUpload.create({ data: { key: "id-scans/aamotorpdx/fresh", createdAt: before(26.9 * HOUR) } });
    expect(await ours()).toMatchObject({ lateLeads: 0, overdueDeletions: 0, importState: "ok" });
    expect(await headline()).toContain("running fine");
  });

  test("a lead that hasn't gone out after 3 minutes, also if the retry job is dead", async () => {
    const pending = { adfStatus: "PENDING" } as const;
    await makeLead({ createdAt: before(3.1 * MINUTE), ...pending });
    await makeLead({ createdAt: before(45 * DAY), ...pending, nextAttemptAt: before(45 * DAY) });
    await makeLead({ dealerSlug: "other", createdAt: before(DAY), ...pending });
    expect(await ours()).toMatchObject({ lateLeads: 2, failedSteps: 0, importState: "ok" });
    expect(await headline()).toContain("attention");
  });

  test("leads held within 24 hours; older ones only count for 30 days, and never as not finished", async () => {
    const held = { heldReason: "TOO_FAST", adfStatus: "PENDING" } as const;
    await makeLead({ createdAt: before(31 * DAY), ...held });
    await makeLead({ createdAt: before(24.1 * HOUR), ...held });
    await makeLead({ dealerSlug: "other", createdAt: before(HOUR), ...held });
    expect(await ours()).toMatchObject({ leads: 1, heldLeads: 1, newHeldLeads: 0, lateLeads: 0, failedSteps: 0 });
    expect(await headline()).toContain("running fine");
    await makeLead({ createdAt: before(23.9 * HOUR), ...held });
    expect(await ours()).toMatchObject({ leads: 2, heldLeads: 2, newHeldLeads: 1, lateLeads: 0, failedSteps: 0 });
    expect(await headline()).toContain("attention");
  });

  test("steps that failed within 24 hours; older ones only count for 30 days", async () => {
    await makeLead({ createdAt: before(3 * DAY), adfProblem: "BOUNCED", adfFailedAt: before(24.1 * HOUR) });
    expect(await ours()).toMatchObject({ failedSteps: 1, newFailedSteps: 0 });
    expect(await headline()).toContain("running fine");
    // A late report about an old email.
    await makeLead({ createdAt: before(2 * DAY), adfProblem: "BOUNCED", adfFailedAt: before(HOUR) });
    await makeLead({ dealerSlug: "other", adfStatus: "FAILED", adfFailedAt: before(HOUR) });
    expect(await ours()).toMatchObject({ failedSteps: 2, newFailedSteps: 1, lateLeads: 0 });
    expect(await headline()).toContain("attention");
  });

  test("forms refused within 24 hours are counted for their dealer", async () => {
    const hour = (ago: number) => new Date(Math.floor((Date.now() - ago) / HOUR) * HOUR);
    await prisma.refusedForms.createMany({
      data: [
        { dealerSlug: "aamotorpdx", startsAt: hour(0), rule: "DEALER_HOUR", forms: 400 },
        { dealerSlug: "aamotorpdx", startsAt: hour(0), rule: "SAME_EMAIL", forms: 2 },
        { dealerSlug: "aamotorpdx", startsAt: hour(23 * HOUR), rule: "BUSY", forms: 30 },
        { dealerSlug: "aamotorpdx", startsAt: hour(25 * HOUR), rule: "BUSY", forms: 1000 },
        { dealerSlug: "other", startsAt: hour(0), rule: "BUSY", forms: 5000 },
      ],
    });
    expect((await ours()).refusedForms).toBe(432);
    expect(inspect(await AdminPage(), { depth: null })).toContain("432");
  });

  test("applications and scans that should have been deleted more than 26 hours ago", async () => {
    const late = before(26.1 * HOUR);
    await makeApplication({ app: { purgeAfter: late } });
    await makeApplication({ app: { purgeAfter: late, encrypted: "", idScanKey: "id-scans/aamotorpdx/stuck" } });
    await makeApplication({ app: { purgeAfter: late, encrypted: "", purgedAt: new Date() } }); // done
    await makeApplication({ lead: { dealerSlug: "other" }, app: { purgeAfter: late } });
    await prisma.idScanUpload.create({ data: { key: "id-scans/aamotorpdx/stray", createdAt: before(27.1 * HOUR) } });
    await prisma.idScanUpload.create({ data: { key: "id-scans/other/stray", createdAt: before(27.1 * HOUR) } });
    expect(await ours()).toMatchObject({ lateLeads: 0, overdueDeletions: 3 });
    expect(await headline()).toContain("attention");
  });
});

describe("what the owner's page says it counts", () => {
  test("30 days for the figures, any age for what is not finished", async () => {
    await resetDb();
    const page = inspect(await AdminPage(), { depth: null }).replace(/\s+/g, " ");
    expect(page).toMatch(/Not finished.{0,40}counts? leads of any age/);
    expect(page).toMatch(/Refused.{0,40}counts? forms of the last 24 hours/);
  });
});

describe("what the portal says about a lead", () => {
  const state = (age: number, extra?: Partial<StepLead>) => {
    const states = stepStates(lead(age, extra), NOW);
    expect(states.map(({ name }) => name)).toEqual(["Lead to DealerCenter"]);
    return states[0];
  };
  test("what went well is quiet", () => {
    expect(state(3600)).toMatchObject({ tone: "done", label: "Sent" });
  });
  test("a new one is in progress, an older one late", () => {
    expect(state(5, { adfStatus: "PENDING" })).toMatchObject({ tone: "waiting", label: "Sending" });
    expect(state(300, { adfStatus: "PENDING" })).toMatchObject({ tone: "late", label: "Trying again" });
  });
  test("one that failed says to enter it by hand, and is never called anything milder", () => {
    expect(state(9000, { adfStatus: "FAILED" })).toMatchObject({ tone: "failed", label: "Not sent", detail: expect.stringMatching(/enter it there yourself/) });
  });
  test("one that may have arrived isn't called unsent", () => {
    expect(state(9000, { adfStatus: "FAILED", adfUnclear: true })).toMatchObject({
      tone: "failed", label: "May not have arrived", short: "Check this", detail: expect.stringMatching(/Check there, and enter it yourself/),
    });
  });
  test.each(["BOUNCED", "BOUNCED_OTHER", "FAILED", "SUPPRESSED"] as const)("one that was sent and %s didn't arrive, whatever else the row says", (adfProblem) => {
    for (const adfStatus of ["SENT", "PENDING"] as const) {
      expect(state(9000, { adfProblem, adfStatus, adfUnclear: true })).toMatchObject({ tone: "failed", label: "Didn't arrive", detail: expect.stringMatching(/enter it there yourself/) });
    }
  });
  test("one marked as spam isn't called lost", () => {
    expect(state(9000, { adfProblem: "COMPLAINED" })).toMatchObject({ tone: "failed", label: "Marked as spam" });
  });
  test("a held one is called held, never late or failed", () => {
    expect(state(9000, { heldReason: "TOO_FAST", adfStatus: "PENDING" })).toMatchObject({ tone: "held", label: "Held" });
  });
});

describe("formats", () => {
  test("times are the dealership's, whatever the server's zone", () => {
    const zone = "America/Los_Angeles";
    const now = new Date("2026-12-15T20:00:00Z");
    expect(formatTime(new Date("2026-12-15T08:05:00Z"), zone, now)).toBe("Today, 12:05 AM");
    expect(formatTime(new Date("2026-12-15T07:55:00Z"), zone, now)).toBe("Yesterday, 11:55 PM");
    expect(formatTime(new Date("2026-12-03T20:00:00Z"), zone, now)).toBe("Dec 3, 12:00 PM");
    expect(formatTime(new Date("2025-12-03T20:00:00Z"), zone, now)).toBe("Dec 3, 2025, 12:00 PM");
    expect(formatTime(new Date("2026-12-15T08:05:00Z"), "America/New_York", now)).toBe("Today, 3:05 AM");
  });
});
