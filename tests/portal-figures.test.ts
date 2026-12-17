import { inspect } from "node:util";
import { renderToStaticMarkup } from "react-dom/server";
import { afterAll, afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { ImportStatus } from "@/components/portal/ImportStatus";
import { ImportTable } from "@/components/portal/ImportTable";
import { prisma } from "@/db/client";
import { allDealers, getDealer } from "@/dealers";
import { dealerOverview, leadFigures } from "@/portal/figures";
import { importState } from "@/watch/attention";
import { formatDuration, formatTime } from "@/portal/format";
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
const lead = (age: number, replyAfter: number | null, extra: Partial<StepLead> = {}): StepLead => ({
  createdAt: ago(age),
  replySentAt: replyAfter === null ? null : new Date(ago(age).getTime() + replyAfter * 1000),
  replyStatus: replyAfter === null ? "PENDING" : "SENT",
  replyUnclear: false,
  adfStatus: "SENT",
  dealerAlertStatus: "SENT",
  adfUnclear: false,
  alertUnclear: false,
  replyProblem: null,
  adfProblem: null,
  alertProblem: null,
  heldReason: null,
  ...extra,
});

describe("lead figures", () => {
  test("nothing to count is no data, not 0", () => {
    expect(leadFigures([], NOW)).toEqual({ leads: 0, heldLeads: 0, medianReplyMs: null, withinPercent: null, claudePercent: null, failedSteps: 0 });
  });

  test("a lead without a reply in time is late, also if it never got one; a fresh one doesn't count yet", () => {
    const leads = [
      lead(3600, 9),
      lead(3600, 30), // exactly in time
      lead(3600, 30.5),
      lead(3600, null, { replyStatus: "FAILED" }),
      lead(3600, null, { replyStatus: "FAILED", replyUnclear: true }),
      lead(31, null),
      lead(29, null), // may still make it
      lead(20, 8),
    ];
    // 3 of 7
    expect(leadFigures(leads, NOW)).toEqual({ leads: 8, heldLeads: 0, medianReplyMs: 19_500, withinPercent: 42, claudePercent: null, failedSteps: 2 });
  });

  test("only leads that were never answered: 0 % and no median; only fresh ones: no data", () => {
    expect(leadFigures([lead(60, null)], NOW)).toMatchObject({ medianReplyMs: null, withinPercent: 0 });
    expect(leadFigures([lead(5, null)], NOW)).toMatchObject({ leads: 1, medianReplyMs: null, withinPercent: null });
  });

  test("100 % only if it is all of them", () => {
    const many = Array.from({ length: 299 }, () => lead(3600, 9));
    expect(leadFigures(many, NOW).withinPercent).toBe(100);
    expect(leadFigures([...many, lead(3600, 31)], NOW).withinPercent).toBe(99);
  });

  test("held leads are counted, and say nothing about replies or failures", () => {
    const held = { heldReason: "TOO_FAST", replyStatus: "FAILED", adfStatus: "FAILED", dealerAlertStatus: "PENDING" } as const;
    const leads = [lead(3600, 9), lead(3600, null, held), lead(3600, null, held)];
    expect(leadFigures(leads, NOW)).toEqual({ leads: 3, heldLeads: 2, medianReplyMs: 9_000, withinPercent: 100, claudePercent: null, failedSteps: 0 });
    expect(leadFigures(leads.slice(1), NOW)).toMatchObject({ leads: 2, heldLeads: 2, medianReplyMs: null, withinPercent: null });
  });

  test("every failed step counts", () => {
    const failed = { replyStatus: "FAILED", adfStatus: "FAILED", dealerAlertStatus: "FAILED" } as const;
    expect(leadFigures([lead(9000, null, failed), lead(9000, 9, { adfStatus: "FAILED" })], NOW).failedSteps).toBe(4);
  });

  test("an email that came back is a failed step, once, and answered nobody in 30 seconds", () => {
    const back = lead(3600, 9, { replyProblem: "BOUNCED", alertProblem: "COMPLAINED" });
    expect(leadFigures([back, lead(3600, null, { replyStatus: "FAILED", replyProblem: "BOUNCED" })], NOW)).toMatchObject({ failedSteps: 3, withinPercent: 0, medianReplyMs: null });
    expect(leadFigures([back, lead(3600, 5)], NOW)).toMatchObject({ withinPercent: 50, medianReplyMs: 5_000 });
    // Even a fresh one is decided: nobody will read it any more.
    expect(leadFigures([lead(10, 2, { replyProblem: "SUPPRESSED" })], NOW).withinPercent).toBe(0);
    // This one did arrive.
    expect(leadFigures([lead(3600, 9, { replyProblem: "COMPLAINED" })], NOW).withinPercent).toBe(100);
  });

  test("the share that Claude wrote, rounded down, of the replies that went out", () => {
    const by = (replySource: "AI" | "TEMPLATE", extra = {}) => lead(3600, 9, { replySource, ...extra });
    const unsent = lead(3600, null, { replySource: "TEMPLATE" });
    expect(leadFigures([by("AI"), by("AI"), by("TEMPLATE"), unsent, by("TEMPLATE", { heldReason: "TOO_FAST" })], NOW).claudePercent).toBe(66);
    expect(leadFigures([lead(3600, 9), unsent], NOW).claudePercent).toBeNull();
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
    expect(ours).toMatchObject({ leads: 1, medianReplyMs: 9000, withinPercent: 100, failedSteps: 0, importState: "failed", lastGoodImport: good });
    expect(ours.dealer.slug).toBe("aamotorpdx");
  });

  test("the states of all websites take one question, and without its answer none is known", async () => {
    await resetDb();
    const slugs = ["second", "third"];
    allDealers().push(...slugs.map((slug) => ({ ...getDealer("aamotorpdx"), slug })));
    const [one, many] = [vi.spyOn(prisma.dealerAccount, "findUnique"), vi.spyOn(prisma.dealerAccount, "findMany")];
    const logged = vi.spyOn(console, "error").mockImplementation(() => {});
    const states = async () => (await dealerOverview()).map(({ websiteState }) => websiteState);
    try {
      await prisma.dealerAccount.create({ data: { dealerSlug: "second", websiteState: "PAUSED" } });
      expect(await states()).toEqual(["ACTIVE", "PAUSED", "ACTIVE"]);
      expect([one.mock.calls.length, many.mock.calls.length]).toEqual([0, 1]);
      many.mockRejectedValueOnce(Object.assign(new Error("away"), { code: "P1001" }));
      expect(await states()).toEqual([null, null, null]);
      expect(logged.mock.calls).toContainEqual(["Website state not read", { code: "P1001" }]);
    } finally {
      allDealers().splice(-slugs.length);
      for (const spy of [one, many, logged]) spy.mockRestore();
    }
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
    await makeLead({ createdAt: before(2.5 * MINUTE), replyStatus: "PENDING", replySentAt: null }); // may be the retry
    // The purge runs once a day, and one run may start later or take longer than the last.
    await makeApplication({ app: { purgeAfter: before(25.9 * HOUR) } });
    await prisma.idScanUpload.create({ data: { key: "id-scans/aamotorpdx/fresh", createdAt: before(26.9 * HOUR) } });
    expect(await ours()).toMatchObject({ lateLeads: 0, overdueDeletions: 0, importState: "ok" });
    expect(await headline()).toContain("running fine");
  });

  test.each([
    ["reply", { replyStatus: "PENDING", replySentAt: null }],
    ["DealerCenter", { adfStatus: "PENDING" }],
    ["alert", { dealerAlertStatus: "PENDING" }],
  ] as const)("a lead whose %s step hasn't gone out after 3 minutes, also if the retry job is dead", async (_step, pending) => {
    await makeLead({ createdAt: before(3.1 * MINUTE), ...pending });
    await makeLead({ createdAt: before(45 * DAY), ...pending, nextAttemptAt: before(45 * DAY) });
    await makeLead({ dealerSlug: "other", createdAt: before(DAY), ...pending });
    expect(await ours()).toMatchObject({ lateLeads: 2, failedSteps: 0, importState: "ok" });
    expect(await headline()).toContain("attention");
  });

  test("leads held within 24 hours; older ones only count for 30 days, and never as not finished", async () => {
    const held = { heldReason: "TOO_FAST", replyStatus: "PENDING", replySentAt: null, adfStatus: "PENDING", dealerAlertStatus: "PENDING" } as const;
    await makeLead({ createdAt: before(31 * DAY), ...held });
    await makeLead({ createdAt: before(24.1 * HOUR), ...held });
    await makeLead({ dealerSlug: "other", createdAt: before(HOUR), ...held });
    expect(await ours()).toMatchObject({ leads: 1, heldLeads: 1, newHeldLeads: 0, lateLeads: 0, failedSteps: 0, withinPercent: null });
    expect(await headline()).toContain("running fine");
    await makeLead({ createdAt: before(23.9 * HOUR), ...held });
    expect(await ours()).toMatchObject({ leads: 2, heldLeads: 2, newHeldLeads: 1, lateLeads: 0, failedSteps: 0 });
    expect(await headline()).toContain("attention");
  });

  test("steps that failed within 24 hours; older ones only count for 30 days", async () => {
    await makeLead({ createdAt: before(3 * DAY), replyProblem: "BOUNCED", replyFailedAt: before(24.1 * HOUR) });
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

describe("step states", () => {
  const states = (of: StepLead) => stepStates(of, NOW).map(({ tone, label }) => [tone, label]);
  test("what went well is quiet, with the reply time as its label", () => {
    expect(states(lead(3600, 8.2))).toEqual([["done", "9 s"], ["done", "Sent"], ["done", "Sent"]]);
  });
  test("a failed step is never called anything milder", () => {
    const failed = { replyStatus: "FAILED", adfStatus: "FAILED", dealerAlertStatus: "FAILED" } as const;
    expect(states(lead(9000, null, failed))).toEqual([["failed", "Not sent"], ["failed", "Not sent"], ["failed", "Not sent"]]);
  });
  test("an unconfirmed reply says that the shopper may have it", () => {
    const [tried] = stepStates(lead(9000, null, { replyStatus: "FAILED", replyUnclear: true }), NOW);
    expect(tried).toMatchObject({ tone: "failed", label: "May not have arrived", detail: expect.stringMatching(/may not have received.*email them yourself/) });
    const [trying] = stepStates(lead(90, null, { replyUnclear: true }), NOW);
    expect(trying).toMatchObject({ tone: "late", label: "May not have arrived", detail: expect.stringContaining("may not have received") });
  });
  test("in the list it asks to be looked at", () => {
    const [reply] = stepStates(lead(9000, null, { replyStatus: "FAILED", replyUnclear: true }), NOW);
    expect(reply.short).toBe("Check this");
  });
  test("an email that may have arrived isn't called unsent, and every failure says what to do", () => {
    const failed = { replyStatus: "FAILED", adfStatus: "FAILED", dealerAlertStatus: "FAILED" } as const;
    const [, crm, alert] = stepStates(lead(9000, null, { ...failed, adfUnclear: true, alertUnclear: true }), NOW);
    expect([crm.label, alert.label]).toEqual(["May not have arrived", "May not have arrived"]);
    expect(crm.detail).toMatch(/Check there, and enter it yourself/);
    const [reply, unsent] = stepStates(lead(9000, null, failed), NOW);
    expect(reply.detail).toMatch(/email or call/);
    expect(unsent.detail).toMatch(/enter it there yourself/);
  });
  test.each(["BOUNCED", "FAILED", "SUPPRESSED"] as const)("an email that was sent and %s didn't arrive, whatever else the row says", (problem) => {
    const back = lead(9000, 8.2, { replyProblem: problem, adfProblem: problem, alertProblem: problem });
    expect(states(back)).toEqual([["failed", "Didn't arrive"], ["failed", "Didn't arrive"], ["failed", "Didn't arrive"]]);
    expect(states({ ...back, replyStatus: "PENDING", replySentAt: null, replyUnclear: true })[0]).toEqual(["failed", "Didn't arrive"]);
    expect(stepStates(back, NOW)[1].detail).toMatch(/enter it there yourself/);
    expect(stepStates(back, NOW)[2].detail).toMatch(/alert address/);
  });
  test("a reply that didn't arrive says to call, only if there is a number", () => {
    const back = lead(9000, 9, { replyProblem: "BOUNCED" });
    expect(stepStates({ ...back, phone: "503-555-0147" }, NOW)[0].detail).toMatch(/Please call them instead/);
    expect(stepStates({ ...back, phone: null }, NOW)[0].detail).not.toMatch(/call/i);
  });
  test("an alert that came back: whoever runs the website should hear of it, and with several addresses it may be only one", () => {
    const back = lead(9000, 9, { alertProblem: "BOUNCED" });
    const detail = (addresses?: number) => stepStates(back, NOW, addresses)[2].detail;
    expect(detail()).toMatch(/company that runs this website/);
    expect(detail()).not.toMatch(/at least one/);
    expect(detail(2)).toMatch(/at least one address/);
    // Nothing is blocked after these.
    for (const alertProblem of ["BOUNCED_OTHER", "FAILED"] as const) expect(stepStates({ ...back, alertProblem }, NOW)[2].detail).not.toMatch(/unblock/);
  });
  test("a reply marked as spam isn't called lost", () => {
    const spam = stepStates(lead(9000, 9, { replyProblem: "COMPLAINED" }), NOW)[0];
    expect(spam).toMatchObject({ tone: "failed", label: "Marked as spam", detail: expect.stringMatching(/don't email them again/i) });
  });
  test("a held lead is called held, never late or failed", () => {
    expect(states(lead(9000, null, { heldReason: "TOO_FAST", adfStatus: "PENDING", dealerAlertStatus: "PENDING" }))).toEqual([
      ["held", "Held"], ["none", "Not sent"], ["none", "Not sent"],
    ]);
  });
  test("a new lead is in progress, an older one late", () => {
    expect(states(lead(5, null, { replyUnclear: true, adfStatus: "PENDING", dealerAlertStatus: "PENDING" }))).toEqual([
      ["waiting", "Sending"], ["waiting", "Sending"], ["waiting", "Sending"],
    ]);
    expect(states(lead(300, null, { adfStatus: "PENDING" })).slice(0, 2)).toEqual([["late", "Not sent yet"], ["late", "Trying again"]]);
  });
});

describe("formats", () => {
  test("durations round up, so 30.2 seconds never looks like in time", () => {
    const shown = [0, 8_200, 30_000, 30_200, 119_000, 121_000, 3 * 3600_000, 50 * 3600_000].map(formatDuration);
    expect(shown).toEqual(["0 s", "9 s", "30 s", "31 s", "119 s", "2 min", "3 h", "2 days"]);
  });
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
