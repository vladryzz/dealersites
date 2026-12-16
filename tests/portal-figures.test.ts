import { afterAll, beforeEach, describe, expect, test } from "vitest";
import { prisma } from "@/db/client";
import { dealerOverview, importState, leadFigures } from "@/portal/figures";
import { formatDuration, formatTime } from "@/portal/format";
import { stepStates, type StepLead } from "@/portal/status";
import { resetDb } from "./helpers/db";
import { makeLead } from "./helpers/leads";

const NOW = new Date("2026-12-15T20:00:00Z");
const ago = (seconds: number) => new Date(NOW.getTime() - seconds * 1000);
const lead = (age: number, replyAfter: number | null, extra: Partial<StepLead> = {}): StepLead => ({
  createdAt: ago(age),
  replySentAt: replyAfter === null ? null : new Date(ago(age).getTime() + replyAfter * 1000),
  replyStatus: replyAfter === null ? "PENDING" : "SENT",
  replyUnclear: false,
  adfStatus: "SENT",
  dealerAlertStatus: "SENT",
  ...extra,
});

describe("lead figures", () => {
  test("nothing to count is no data, not 0", () => {
    expect(leadFigures([], NOW)).toEqual({ leads: 0, medianReplyMs: null, withinPercent: null, failedSteps: 0 });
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
    expect(leadFigures(leads, NOW)).toEqual({ leads: 8, medianReplyMs: 19_500, withinPercent: 42, failedSteps: 2 });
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

  test("every failed step counts", () => {
    const failed = { replyStatus: "FAILED", adfStatus: "FAILED", dealerAlertStatus: "FAILED" } as const;
    expect(leadFigures([lead(9000, null, failed), lead(9000, 9, { adfStatus: "FAILED" })], NOW).failedSteps).toBe(4);
  });
});

describe("import state", () => {
  const run = (hours: number, ok = true) => ({ startedAt: ago(hours * 3600), ok });
  test("failed, overdue and missing imports are told apart from good ones", () => {
    expect(importState(null, NOW)).toBe("never");
    expect(importState(run(2.9), NOW)).toBe("ok");
    expect(importState(run(3.4), NOW)).toBe("ok"); // the next one may be a little late
    expect(importState(run(3.6), NOW)).toBe("overdue");
    expect(importState(run(1, false), NOW)).toBe("failed");
    expect(importState(run(9, false), NOW)).toBe("overdue");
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
});

describe("step states", () => {
  const states = (of: StepLead) => stepStates(of, NOW).map(({ tone, label }) => [tone, label]);
  test("what went well is quiet, with the reply time as its label", () => {
    expect(states(lead(3600, 8.2))).toEqual([["done", "9 s"], ["done", "Sent"], ["done", "Sent"]]);
  });
  test("a failed step is never called anything milder", () => {
    const failed = { replyStatus: "FAILED", adfStatus: "FAILED", dealerAlertStatus: "FAILED" } as const;
    expect(states(lead(9000, null, failed))).toEqual([["failed", "Not answered"], ["failed", "Not confirmed"], ["failed", "Not confirmed"]]);
  });
  test("an unconfirmed reply says that the shopper may have it", () => {
    const [tried] = stepStates(lead(9000, null, { replyStatus: "FAILED", replyUnclear: true }), NOW);
    expect(tried).toMatchObject({ tone: "failed", label: "Not confirmed", detail: expect.stringContaining("may have received") });
    const [trying] = stepStates(lead(90, null, { replyUnclear: true }), NOW);
    expect(trying).toMatchObject({ tone: "late", label: "Not confirmed", detail: expect.stringContaining("may have received") });
  });
  test("a new lead is in progress, an older one late", () => {
    expect(states(lead(5, null, { replyUnclear: true, adfStatus: "PENDING", dealerAlertStatus: "PENDING" }))).toEqual([
      ["waiting", "Sending"], ["waiting", "Sending"], ["waiting", "Sending"],
    ]);
    expect(states(lead(300, null, { adfStatus: "PENDING" })).slice(0, 2)).toEqual([["late", "Not answered yet"], ["late", "Trying again"]]);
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
