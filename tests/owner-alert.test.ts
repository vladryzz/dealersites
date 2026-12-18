import { inspect } from "node:util";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { prisma } from "@/db/client";
import type { Prisma } from "@/generated/prisma/client";
import { EmailFailure, setEmailTransport } from "@/leads/email";
import { ownerAddressMark } from "@/watch/owner-address";
import { checkForTrouble } from "@/watch/owner-alert";
import { undelivered } from "@/watch/undelivered";
import { noteProblem } from "@/leads/bounce";
import { queueHeldNotices } from "@/leads/held-notice";
import { sendDueNotices } from "@/leads/notice";
import { countRefusal } from "@/leads/refusals";
import { readReport } from "@/leads/webhook";
import type { JobName } from "@/watch/jobs";
import { TEST_KEY } from "./helpers/credit";
import { resetDb } from "./helpers/db";
import { FakeProvider } from "./helpers/email";
import { makeApplication, makeLead } from "./helpers/leads";
import { consoleOf, fakeRequest } from "./helpers/request";
import { event, WEBHOOK_SECRET } from "./helpers/webhook";

// The emails to the owner: when a trouble starts, goes on and is over.

vi.mock("next/headers", async () => (await import("./helpers/request")).nextHeaders());
vi.mock("@/auth/session", async (original) => ({
  ...(await original<typeof import("@/auth/session")>()),
  requireUser: async () => ({ id: "u", email: "sam@example.com", role: "OWNER", dealerSlug: null }),
}));
const { default: AdminPage } = await import("@/app/(platform)/admin/page");

const SLUG = "aamotorpdx";
const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
const START = new Date("2026-12-16T18:00:00Z").getTime();
const ago = (ms: number) => new Date(Date.now() - ms);

const jobRan = (name: JobName, at = new Date()) =>
  prisma.jobRun.upsert({ where: { name }, create: { name, lastSuccessAt: at }, update: { lastSuccessAt: at } });
const imported = (ok: boolean, startedAt = new Date(), fileChangedAt: Date | null = null) =>
  prisma.importRun.create({ data: { dealerSlug: SLUG, ok, startedAt, fileChangedAt, rows: 1, added: 0, updated: 0, sold: 0, error: ok ? null : "NoSuchKey" } });
/** All is well at this moment. */
async function allWell() {
  for (const name of ["retry-leads", "import-inventory", "purge-pii"] as const) await jobRan(name);
  await imported(true);
}
/** One run of the watch, as every job does it. The jobs themselves are fine unless told otherwise. */
async function watch({ jobs = true } = {}) {
  if (jobs) await allWell();
  expect(await checkForTrouble()).toBe(true);
  return sendDueNotices();
}
const later = (ms: number) => vi.setSystemTime(Date.now() + ms);
const subjects = () => provider.delivered.map(({ subject }) => subject);
const last = () => provider.delivered.at(-1)!;
const failLead = (extra: Parameters<typeof makeLead>[0] = {}) => {
  const now = new Date();
  const lead = { adfProblem: "BOUNCED" as const, ...extra };
  return makeLead({
    createdAt: now,
    ...((lead.adfProblem || lead.adfStatus === "FAILED") && { adfFailedAt: now }),
    ...lead,
  });
};
/** Another trouble, which has nothing to do with emails. */
const failDeletion = () => makeApplication({ app: { purgeAfter: ago(27 * HOUR) } });
const page = async () => inspect(await AdminPage(), { depth: null }).replace(/\s+/g, " ");

/** The owner had an email at the present address long ago, so this address isn't news. */
const wroteBefore = () =>
  prisma.notice.create({ data: { kind: "OWNER", subject: "Old", text: "t", createdAt: ago(60 * DAY), lastTriedAt: ago(60 * DAY), sentAt: ago(60 * DAY), sentTo: ownerAddressMark() } });
const NOT_OLD = { subject: { not: "Old" } };

let provider: FakeProvider;
beforeEach(async () => {
  await resetDb();
  fakeRequest.reset();
  vi.useFakeTimers({ toFake: ["Date"], now: START });
  provider = new FakeProvider();
  setEmailTransport(provider.send);
  vi.stubEnv("PLATFORM_SENDING_DOMAIN", "platform.example.com");
  vi.stubEnv("OWNER_ALERT_EMAIL", "sam@owner.example.com, kim@owner.example.com");
  vi.stubEnv("PII_ENCRYPTION_KEY", TEST_KEY);
  vi.stubEnv("RESEND_WEBHOOK_SECRET", WEBHOOK_SECRET);
  await wroteBefore();
});
afterEach(() => {
  vi.useRealTimers();
  setEmailTransport(null);
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

test("nothing is sent while all is well", async () => {
  await makeLead();
  expect(await watch()).toBe(0);
  expect(provider.requests).toEqual([]);
});

describe("from start to end", () => {
  test("one email when it starts, one reminder a day, one when it is over", async () => {
    const lead = await failLead();
    expect(await watch()).toBe(1);
    expect(last()).toMatchObject({ to: ["sam@owner.example.com", "kim@owner.example.com"], from: "Dealer Sites <alerts@platform.example.com>" });
    expect(last().replyTo).toBeUndefined();
    for (let minutes = 0; minutes < 23; minutes++) {
      later(HOUR);
      await watch();
    }
    expect(provider.requests).toHaveLength(1);
    // It goes on: another lead fails.
    await prisma.lead.update({ where: { id: lead.id }, data: { adfFailedAt: new Date() } });
    later(HOUR);
    await watch();
    await watch();
    expect(provider.requests).toHaveLength(2);
    expect(last().text).toMatch(/STILL/);
    later(22 * HOUR);
    await watch();
    expect(provider.requests).toHaveLength(2);
    // Nothing has failed for 24 hours, but nothing was sent either.
    later(1.1 * HOUR);
    await watch();
    later(5 * DAY);
    await watch();
    expect(provider.requests).toHaveLength(3);
    expect(last().text).not.toMatch(/OVER|again/);
    expect(last().text).toMatch(/can't tell whether it is fixed/);
  });

  test("the email says which dealer, what, since when, what to look at, and where", async () => {
    await failLead({ firstName: "Leaky", email: "leaky@example.com", phone: "503-555-0147", message: "Leaky" });
    later(3 * MINUTE);
    await watch();
    expect(last().subject).toBe("A&A MOTOR PDX: a lead didn't reach DealerCenter");
    for (const part of ["A&A MOTOR PDX", "1 lead", "DealerCenter", "Dec 16, 10:00 AM", "https://app.platform.example.com/admin", "What to do:"]) expect(last().text).toContain(part);
    expect(JSON.stringify(provider.delivered)).not.toMatch(/leaky|0147|NoSuchKey/i);
  });

  test("one that comes and goes sends at most one email an hour", async () => {
    for (let minute = 0; minute < 10 * 60; minute++) {
      if (minute % 5 === 0) await allWell();
      vi.setSystemTime(Date.now() + 1);
      await imported(minute % 4 >= 2);
      await watch({ jobs: false });
      later(MINUTE);
    }
    expect(provider.requests.length).toBeGreaterThan(1);
    expect(provider.requests.length).toBeLessThanOrEqual(10);
  }, 120_000);

  test("a short spell is one email at its start and one an hour later", async () => {
    await allWell();
    later(MINUTE);
    await imported(false);
    await watch({ jobs: false });
    for (let i = 0; i < 6; i++) {
      later(10 * MINUTE);
      await watch();
    }
    later(DAY);
    await watch();
    expect(subjects()).toEqual(["A&A MOTOR PDX: the inventory import failed", "Over: cars come in from DealerCenter again (A&A MOTOR PDX)"]);
  });

  test("several at once go into one email", async () => {
    await failLead();
    await failDeletion();
    await imported(false);
    for (const name of ["retry-leads", "import-inventory", "purge-pii"] as const) await jobRan(name);
    await watch({ jobs: false });
    expect(provider.delivered).toHaveLength(1);
    expect(last().subject).toBe("3 things need your attention");
    for (const part of [/should have been deleted/, /1 lead/, /import/]) expect(last().text).toMatch(part);
  });
});

describe("what counts", () => {
  const starts = async (part: RegExp, how?: Parameters<typeof watch>[0]) => {
    await watch(how);
    expect(provider.delivered).toHaveLength(1);
    expect(last().text).toMatch(part);
    return last();
  };

  test("a lead whose emails are late, until they are out", async () => {
    const lead = await makeLead({ createdAt: ago(4 * MINUTE), adfStatus: "PENDING" });
    await starts(/hasn't gone out/);
    await prisma.lead.update({ where: { id: lead.id }, data: { adfStatus: "SENT", adfSentAt: new Date() } });
    later(HOUR);
    await watch();
    expect(last().text).toMatch(/OVER/);
  });
  test.each([
    ["never went out", { adfProblem: null, adfStatus: "FAILED" }],
    ["came back", { adfProblem: "BOUNCED" }],
    ["was marked as spam", { adfProblem: "COMPLAINED" }],
  ] as const)("the first lead for DealerCenter that %s, for 24 hours, and nobody is told that it works without a sign of it", async (_, extra) => {
    await failLead(extra);
    await starts(/1 lead didn't reach DealerCenter/);
    expect(await page()).toContain("needs attention");
    later(24.1 * HOUR);
    await watch();
    expect(provider.delivered).toHaveLength(2);
    expect(last().text).not.toMatch(/OVER|again/);
    expect(last().text).toMatch(/can't tell whether it is fixed/);
    expect(last().text).toMatch(/What to do: Send a test form/);
    expect(await page()).toContain("running fine");
    later(3 * DAY);
    await watch();
    expect(provider.delivered).toHaveLength(2);
  });

  test("a clear rise is told too, at most once an hour", async () => {
    await failLead();
    await watch();
    await failLead();
    later(2 * HOUR);
    await watch();
    expect(provider.delivered).toHaveLength(1); // 2 isn't much more than 1
    await failLead();
    await watch();
    expect(provider.delivered).toHaveLength(2);
    expect(last().text).toMatch(/3 leads/);
    expect(last().subject).toMatch(/^Worse: /);
    for (let i = 0; i < 6; i++) await failLead();
    later(59 * MINUTE);
    await watch();
    expect(provider.delivered).toHaveLength(2);
    later(2 * MINUTE);
    await watch();
    expect(provider.delivered).toHaveLength(3);
    expect(last().text).toMatch(/9 leads/);
    later(2 * HOUR);
    await watch();
    expect(provider.delivered).toHaveLength(3);
  });

  test("failed emails are over once a later one of that step was sent and nothing bad was heard of it for an hour", async () => {
    await failLead();
    await starts(/1 lead didn't reach DealerCenter/);
    later(MINUTE);
    const next = await makeLead({ createdAt: new Date(), adfSentAt: new Date() });
    later(59 * MINUTE);
    await watch();
    expect(provider.delivered).toHaveLength(1);
    // It came back too.
    await prisma.lead.update({ where: { id: next.id }, data: { adfProblem: "BOUNCED", adfFailedAt: new Date() } });
    later(2 * HOUR);
    await watch();
    expect(provider.delivered).toHaveLength(1);
    expect(await page()).toContain("needs attention");
    await makeLead({ createdAt: new Date(), adfSentAt: new Date() });
    later(61 * MINUTE);
    await watch();
    expect(subjects()[1]).toBe("Over: leads reach DealerCenter again (A&A MOTOR PDX)");
    expect(await page()).toContain("running fine");
  });

  test("late emails that were given up aren't called fixed", async () => {
    const lead = await makeLead({ createdAt: ago(4 * MINUTE), adfStatus: "PENDING" });
    await starts(/hasn't gone out/);
    later(90 * MINUTE);
    await prisma.lead.update({ where: { id: lead.id }, data: { adfStatus: "FAILED", adfFailedAt: new Date() } });
    await watch();
    expect(provider.delivered).toHaveLength(2);
    expect(last().text).not.toMatch(/OVER|go out again/);
    expect(last().text).toMatch(/gave up/);
  });

  test("a failed import", async () => {
    await allWell();
    later(HOUR);
    await imported(false);
    await checkForTrouble();
    await sendDueNotices();
    expect(last().text).toMatch(/last inventory import failed/i);
    expect(last().text).toContain("Dec 16, 10:00 AM"); // since the last good one
  });
  test("a file from DealerCenter that stopped changing, until a newer one arrives", async () => {
    const jobsRan = async () => {
      for (const name of ["retry-leads", "import-inventory", "purge-pii"] as const) await jobRan(name);
    };
    const file = new Date();
    later(25 * HOUR);
    await jobsRan();
    await imported(true, new Date(), file);
    await watch({ jobs: false });
    expect(provider.delivered).toHaveLength(0);
    expect(await page()).toContain("All dealers are running fine");

    later(3 * HOUR);
    await jobsRan();
    await imported(true, new Date(), file);
    await watch({ jobs: false });
    expect(subjects()).toEqual(["A&A MOTOR PDX: DealerCenter's file is old"]);
    for (const part of ["more than a day", "Dec 16, 10:00 AM", "Ask DealerCenter"]) expect(last().text).toContain(part);
    expect(await page()).toMatch(/1 dealer needs attention/);

    later(3 * HOUR);
    await jobsRan();
    await imported(true, new Date(), ago(HOUR));
    await watch({ jobs: false });
    expect(last().subject).toBe("Over: cars come in from DealerCenter again (A&A MOTOR PDX)");
    expect(await page()).toContain("All dealers are running fine");
  });
  describe("gaps in DealerCenter's file", () => {
    const file = async (gaps: Partial<Prisma.ImportRunCreateInput>) => {
      for (const name of ["retry-leads", "import-inventory", "purge-pii"] as const) await jobRan(name);
      const none = { skipped: 0, noPrice: 0, noMileage: 0, noPhoto: 0 };
      await prisma.importRun.create({ data: { dealerSlug: SLUG, ok: true, startedAt: new Date(), rows: 20, added: 0, updated: 0, sold: 0, ...none, ...gaps } });
      await watch({ jobs: false });
    };
    test("many are told until a better file comes, and a failed import in between says nothing about it", async () => {
      await file({ skipped: 3, noPhoto: 1 });
      expect(subjects()).toEqual(["A&A MOTOR PDX: the car file has gaps"]);
      expect(last().text).toContain("20 cars: 3 more were skipped and 1 has no photo that we can use.");
      expect(await page()).toContain("1 dealer needs attention");
      later(2 * HOUR);
      for (const name of ["retry-leads", "import-inventory", "purge-pii"] as const) await jobRan(name);
      await imported(false);
      await watch({ jobs: false });
      expect(subjects()[1]).toBe("A&A MOTOR PDX: the inventory import failed");
      later(2 * HOUR);
      await file({});
      expect(last().text).toContain("had the price, mileage and photos of most cars");
      expect(await page()).toContain("running fine");
    });
    test.each([{ noPrice: 10 }, { noMileage: 20 }, { noPhoto: 10 }])("half of the cars without something: %j", async (gaps) => {
      await file(gaps);
      expect(subjects()).toEqual(["A&A MOTOR PDX: the car file has gaps"]);
    });
    test("a few are only marked on the owner's page", async () => {
      await file({ skipped: 1, noPrice: 9, noPhoto: 4 });
      expect(provider.requests).toEqual([]);
      expect(await page()).toContain("running fine");
      expect(await page()).toMatch(/importGaps: \{ isSerious: false/);
      later(HOUR);
      await file({ noPrice: 2, noPhoto: 1 });
      expect(await page()).toMatch(/importGaps: null/);
    });
  });
  test("overdue deletions", async () => {
    await makeApplication({ app: { purgeAfter: ago(27 * HOUR) } });
    expect((await starts(/should have been deleted/)).text).not.toMatch(/testy|McSample/i);
  });
  test("refused forms from 20 in an hour, also across the full hour, but not 10 an hour", async () => {
    vi.setSystemTime(START - 5 * MINUTE);
    const refuse = async (count: number) => {
      for (let i = 0; i < count; i++) await countRefusal(SLUG, "BUSY");
    };
    await consoleOf(async () => {
      await refuse(10);
      later(55 * MINUTE);
      await watch();
      later(10 * MINUTE);
      await refuse(10);
    });
    await watch();
    expect(provider.requests).toEqual([]);
    later(5 * HOUR);
    vi.setSystemTime(Math.ceil(Date.now() / HOUR) * HOUR - 10 * MINUTE);
    await consoleOf(() => refuse(12));
    later(20 * MINUTE);
    await consoleOf(() => refuse(8));
    await starts(/20 forms were refused within an hour/);
  });
  test("held leads alone don't: there is another email for those", async () => {
    await makeLead({ heldReason: "TOO_FAST", adfStatus: "PENDING", createdAt: ago(HOUR) });
    await watch();
    expect(provider.requests).toEqual([]);
  });
  test.each<[JobName, number, RegExp]>([
    ["retry-leads", 5 * MINUTE, /sends unfinished emails/],
    ["import-inventory", 3.5 * HOUR, /loads the cars/],
    ["purge-pii", 26 * HOUR, /deletes old/],
  ])("the job %s when it hasn't worked in its normal time", async (name, limit, part) => {
    await allWell();
    const since = new Date(Date.now() - limit + MINUTE / 2);
    await jobRan(name, since);
    await watch({ jobs: false });
    expect(provider.requests).toEqual([]);
    later(MINUTE);
    await watch({ jobs: false });
    expect(provider.delivered).toHaveLength(1);
    expect(last().text).toMatch(part);
    await jobRan(name);
    later(HOUR);
    await allWell();
    await watch();
    expect(provider.delivered).toHaveLength(2);
    expect(last().text).toMatch(/OVER/);
  });
  test("the owner's page counts what concerns every dealer apart from the dealers", async () => {
    await allWell();
    await jobRan("purge-pii", ago(30 * HOUR));
    expect(await page()).toContain("'1 thing needs attention'");
    expect(await page()).toMatch(/label: 'Stopped', note: 'Last worked: yesterday/);
    await failLead();
    expect(await page()).toContain("'2 things need attention'");
  });

  test("jobs that never ran: no alarm before one of them has worked, but the page says it", async () => {
    await prisma.jobRun.deleteMany();
    later(5 * DAY);
    await watch({ jobs: false });
    expect(provider.requests).toEqual([]);
    expect(await page()).toMatch(/haven't run yet/);
    expect(await page()).not.toContain("running fine");
    await jobRan("import-inventory");
    await jobRan("retry-leads");
    await imported(true);
    later(MINUTE);
    await watch({ jobs: false });
    expect(provider.requests).toEqual([]);
    later(27 * HOUR);
    await jobRan("import-inventory");
    await jobRan("retry-leads");
    await imported(true);
    await starts(/deletes old/, { jobs: false });
    expect(await page()).toMatch(/Never worked/);
  });

  test("a stopped import job is one trouble, not one more for each dealer, and ends nothing", async () => {
    await allWell();
    later(MINUTE);
    await imported(false);
    await watch({ jobs: false });
    expect(last().text).toMatch(/last inventory import failed/i);
    later(4 * HOUR);
    for (const name of ["retry-leads", "purge-pii"] as const) await jobRan(name);
    await watch({ jobs: false });
    expect(provider.delivered).toHaveLength(2);
    expect(last().text).toMatch(/loads the cars/);
    expect(last().text).not.toMatch(/overdue|OVER/);
    expect(await page()).not.toMatch(/dealer needs/);
  });

  test("the same troubles make the owner's page say that something is wrong, the jobs included", async () => {
    await allWell();
    expect(await page()).toContain("running fine");
    await jobRan("retry-leads", ago(6 * MINUTE));
    expect(await page()).not.toContain("running fine");
    expect(await page()).toMatch(/sends unfinished emails/);
    await allWell();
    await consoleOf(async () => {
      for (let i = 0; i < 20; i++) await countRefusal(SLUG, "BUSY");
    });
    expect(await page()).toMatch(/1 dealer needs attention/);
  });
});

describe("exactly one email", () => {
  test("of runs that overlap", async () => {
    await allWell();
    await failLead();
    await Promise.all(Array.from({ length: 4 }, async () => (await checkForTrouble(), await sendDueNotices())));
    expect(provider.requests).toHaveLength(1);
  });

  test("a run that died while sending: the next one sends the same again once its time is over", async () => {
    await allWell();
    await failLead();
    await watch();
    await prisma.notice.updateMany({ where: NOT_OLD, data: { sentAt: null, nextAttemptAt: ago(1) } });
    await prisma.trouble.updateMany({ data: { toldOn: false, toldAt: null, noticeId: (await prisma.notice.findFirstOrThrow({ where: NOT_OLD })).id } });
    await watch();
    expect(provider.requests).toHaveLength(2);
    expect(provider.requests[1]).toEqual(provider.requests[0]);
    later(MINUTE);
    await watch();
    expect(provider.requests).toHaveLength(2);
  });

  test("after an unclear failure the same text goes out again, and nothing else meanwhile", async () => {
    await allWell();
    await failLead();
    provider.after = () => {
      throw new EmailFailure("timeout", { mayHaveGone: true });
    };
    await consoleOf(() => watch());
    provider.after = () => {};
    await failDeletion();
    await watch();
    expect(provider.requests).toHaveLength(1);
    later(MINUTE);
    await watch();
    expect(provider.requests[1]).toEqual(provider.requests[0]);
    later(MINUTE);
    await watch();
    expect(subjects()).toEqual(["A&A MOTOR PDX: a lead didn't reach DealerCenter", "A&A MOTOR PDX: old credit applications aren't deleted"]);
  });

  test("one that is given up is told again in a new email", async () => {
    await failLead();
    provider.before = () => {
      throw new EmailFailure("resend_422");
    };
    await consoleOf(async () => {
      for (let i = 0; i < 90 && provider.requests.length < 6; i++) {
        await watch();
        later(5 * MINUTE);
      }
    });
    expect(new Set(provider.requests.map(({ idempotencyKey }) => idempotencyKey)).size).toBe(1);
    provider.before = () => {};
    await watch();
    expect(subjects()).toEqual(["A&A MOTOR PDX: a lead didn't reach DealerCenter"]);
  });
});

test("a check that fails sends nothing, says so and logs only a code", async () => {
  await failLead();
  vi.spyOn(prisma.importRun, "findFirst").mockRejectedValueOnce(Object.assign(new Error("leaky"), { code: "P1001" }));
  const output = await consoleOf(async () => expect(await checkForTrouble()).toBe(false));
  expect(output).toContain("P1001");
  expect(output).not.toContain("leaky");
  expect(await prisma.notice.count({ where: NOT_OLD })).toBe(0);
});

test("a dealer whose data can't be read doesn't keep the others' troubles from the owner, and nothing of it is called over", async () => {
  await allWell();
  later(MINUTE);
  await imported(false);
  await watch({ jobs: false });
  later(2 * HOUR);
  await allWell();
  await jobRan("purge-pii", ago(30 * HOUR));
  vi.spyOn(prisma.lead, "count").mockRejectedValue(Object.assign(new Error("leaky"), { code: "P1001" }));
  const output = await consoleOf(async () => expect(await checkForTrouble()).toBe(false));
  expect(output).toContain("P1001");
  expect(output).not.toContain("leaky");
  await sendDueNotices();
  expect(provider.delivered).toHaveLength(2);
  expect(last().text).toMatch(/deletes old/);
  expect(last().text).not.toMatch(/OVER/);
});

test("the email about trouble goes out before those about held leads, however long these have been waiting", async () => {
  const row = { dealerSlug: SLUG, kind: "HELD" as const, subject: "s", text: "t", lastTriedAt: ago(HOUR), nextAttemptAt: ago(HOUR) };
  await prisma.notice.createMany({ data: [row, row] });
  await failLead();
  await watch();
  expect(subjects()).toEqual(["A&A MOTOR PDX: a lead didn't reach DealerCenter", "s", "s"]);
});

test("notices of every kind go out by age", async () => {
  const kinds = ["HELD", "ADF_PROBLEM", "REPLY_PROBLEM", "HELD"] as const;
  // The oldest was tried before, so it became due last.
  for (const [i, kind] of kinds.entries()) {
    await prisma.notice.create({ data: { dealerSlug: SLUG, kind, subject: String(i), text: "t", createdAt: ago((9 - i) * MINUTE), lastTriedAt: ago(HOUR), nextAttemptAt: ago(i * MINUTE) } });
  }
  await sendDueNotices();
  expect(subjects()).toEqual(["0", "1", "2", "3"]);
});

describe("a new address for alerts", () => {
  test("one email says so, and the owner's page waits for it quietly", async () => {
    vi.stubEnv("OWNER_ALERT_EMAIL", "sam@new.example.com");
    await allWell();
    expect(await page()).toContain("Checking your address");
    expect(await page()).toContain("running fine");
    expect(await watch()).toBe(1);
    expect(last()).toMatchObject({ to: ["sam@new.example.com"], subject: "Alerts now go to this address" });
    expect(last().text).toContain("There is nothing to do.");
    later(59 * MINUTE);
    expect(await page()).toContain("Checking your address");
    later(2 * MINUTE);
    expect(await watch()).toBe(0);
    expect(await page()).not.toContain("Checking your address");
    later(3 * DAY);
    expect(await watch()).toBe(0);
  });
  test("the very first one is told too, but not the same addresses written differently", async () => {
    vi.stubEnv("OWNER_ALERT_EMAIL", "KIM@owner.example.com,sam@owner.example.com");
    expect(await watch()).toBe(0);
    await prisma.notice.deleteMany();
    expect(await watch()).toBe(1);
    expect(subjects()).toEqual(["Alerts now go to this address"]);
  });
  test("with news at the same time it is one email", async () => {
    vi.stubEnv("OWNER_ALERT_EMAIL", "sam@new.example.com");
    await failLead();
    expect(await watch()).toBe(1);
    expect(last().subject).toBe("A&A MOTOR PDX: a lead didn't reach DealerCenter");
    expect(last().text).toContain("Alerts now go to this address.");
    later(MINUTE);
    expect(await watch()).toBe(0);
  });
  test("the owner's page says what is really happening", async () => {
    await prisma.notice.deleteMany();
    await allWell();
    expect(await page()).toContain("No email has gone to the address in OWNER_ALERT_EMAIL yet");
    expect(await checkForTrouble()).toBe(true);
    expect(await page()).toContain("An email to the address in OWNER_ALERT_EMAIL is on its way");
    await sendDueNotices();
    expect(await page()).toContain("We sent an email to the address in OWNER_ALERT_EMAIL (today, 10:00 AM)");
    later(61 * MINUTE);
    expect(await page()).not.toContain("Checking your address");
  });
  test("if it comes back, the owner's page says that instead, and it isn't sent again at once", async () => {
    vi.stubEnv("OWNER_ALERT_EMAIL", "sam@new.example.com");
    await watch();
    await prisma.notice.updateMany({ where: NOT_OLD, data: { problem: "BOUNCED", failedAt: new Date() } });
    later(2 * HOUR);
    expect(await watch()).toBe(0);
    expect(await page()).toContain("Your alerts don't arrive");
    expect(await page()).not.toContain("Checking your address");
  });
});

describe("when the owner's own alerts don't arrive", () => {
  const report = async (type: string, emailId: string) => noteProblem(readReport(Buffer.from(JSON.stringify(event(type, emailId))))!);
  const idOfLast = () => `id-${last().idempotencyKey}`;

  test.each([["email.bounced", /came back/], ["email.suppressed", /came back/], ["email.complained", /spam/], ["email.failed", /couldn't be sent/]])(
    "%s: the owner's page says so, and what to do, until a later one went out", async (type, words) => {
      await failLead();
      await watch();
      expect(await page()).not.toContain("Your alerts don't arrive");
      await consoleOf(() => report(type, idOfLast()));
      expect(await page()).toContain("Your alerts don't arrive");
      expect(await page()).toMatch(words);
      expect(await page()).toContain("at least one address");
      if (type !== "email.failed") expect(await page()).toContain("Suppressions");
      expect(provider.requests).toHaveLength(1);
      await failDeletion();
      later(MINUTE);
      await watch();
      expect(provider.delivered).toHaveLength(2);
      expect(await page()).not.toContain("Your alerts don't arrive");
    },
  );

  test("one that was given up shows too", async () => {
    await failLead();
    provider.before = () => {
      throw new EmailFailure("resend_422");
    };
    await consoleOf(async () => {
      for (let i = 0; i < 90 && provider.requests.length < 6; i++) {
        await watch();
        later(5 * MINUTE);
      }
      await watch();
    });
    expect(await page()).toContain("Your alerts don't arrive");
    expect(await page()).toMatch(/couldn't be sent/);
  });

  test("the email about held leads that came back shows too, and one that arrives ends it", async () => {
    const held = { heldReason: "TOO_FAST", adfStatus: "PENDING" } as const;
    await makeLead(held);
    await allWell();
    await queueHeldNotices();
    await watch();
    expect(subjects()).toEqual(["A&A MOTOR PDX: 1 lead held"]);
    expect(await page()).not.toContain("Your alerts don't arrive");
    await consoleOf(() => report("email.bounced", idOfLast()));
    expect(await page()).toContain("Your alerts don't arrive");
    expect(await undelivered(new Date(), { forHealth: true })).toMatchObject({ problem: "BOUNCED" });
    expect(await watch()).toBe(0); // no loop
    later(2 * HOUR);
    await makeLead(held);
    await queueHeldNotices();
    expect(await watch()).toBe(1);
    expect(await page()).not.toContain("Your alerts don't arrive");
  });

  test("a test follows the email about held leads that came back, a day later", async () => {
    await makeLead({ heldReason: "TOO_FAST", adfStatus: "PENDING" });
    await queueHeldNotices();
    await watch();
    await consoleOf(() => report("email.bounced", idOfLast()));
    later(24.1 * HOUR);
    expect(await watch()).toBe(1);
    expect(last().subject).toBe("Test: do our alerts arrive?");
  });

  test("the warning says since when and how it ends, and is gone once the address was changed", async () => {
    await failLead();
    await watch();
    await consoleOf(() => report("email.bounced", idOfLast()));
    later(2 * DAY);
    expect(await page()).toMatch(/Since Dec 16, 10:00 AM/);
    expect(await page()).toMatch(/We send a test once a day, and this warning goes away with the first email that arrives/);
    const { sentTo } = await prisma.notice.findFirstOrThrow({ where: NOT_OLD });
    expect(sentTo).toMatch(/^[0-9a-f]{4}$/);
    // The same addresses, written differently.
    vi.stubEnv("OWNER_ALERT_EMAIL", "Kim@owner.example.com,sam@owner.example.com");
    expect(await page()).toContain("Your alerts don't arrive");
    vi.stubEnv("OWNER_ALERT_EMAIL", "sam@new.example.com");
    expect(await page()).not.toContain("Your alerts don't arrive");
  });

  test("one that was given up remembers the address too", async () => {
    await failLead();
    provider.before = () => {
      throw new EmailFailure("resend_422");
    };
    await consoleOf(async () => {
      for (let i = 0; i < 90 && provider.requests.length < 6; i++) {
        await watch();
        later(5 * MINUTE);
      }
    });
    expect(await page()).toContain("Your alerts don't arrive");
    vi.stubEnv("OWNER_ALERT_EMAIL", "sam@new.example.com");
    expect(await page()).not.toContain("Your alerts don't arrive");
  });

  describe("a test once a day", () => {
    const TEST = "Test: do our alerts arrive?";
    const comesBack = async (type = "email.bounced") => void (await consoleOf(() => report(type, idOfLast())));

    test("goes out until one arrives, and never two in a day", async () => {
      await failLead();
      await watch();
      await comesBack();
      await prisma.lead.updateMany({ data: { adfProblem: null, adfFailedAt: null } });
      await prisma.trouble.deleteMany();
      for (let hour = 0; hour < 23; hour++) {
        later(HOUR);
        await watch();
      }
      expect(provider.delivered).toHaveLength(1);
      expect(await page()).toContain("We send a test once a day");
      for (let day = 1; day <= 3; day++) {
        later((day === 1 ? 1.1 : 24.1) * HOUR);
        expect(await watch()).toBe(1);
        expect(await watch()).toBe(0);
        expect(last().subject).toBe(TEST);
        expect(last().text).toContain("One of your addresses doesn't get our emails. See the owner's page.");
        expect(last().text).toContain("https://app.platform.example.com/admin");
        expect(last().text).not.toContain("nothing to do");
        expect(provider.delivered).toHaveLength(1 + day);
        await comesBack();
        // Since the first one: a test that fails too is no news.
        expect(await page()).toMatch(day === 1 ? /Since yesterday, 10:00 AM/ : /Since Dec 16, 10:00 AM/);
      }
      later(24.1 * HOUR);
      await watch();
      expect(await page()).not.toContain("Your alerts don't arrive");
      expect(await page()).toContain("We sent an email to the address in OWNER_ALERT_EMAIL");
      later(61 * MINUTE);
      await watch();
      expect(await page()).not.toContain("Checking your address");
      later(3 * DAY);
      await watch();
      expect(provider.delivered).toHaveLength(5);
    });
    test("to a single address it says that all is well if it arrives", async () => {
      vi.stubEnv("OWNER_ALERT_EMAIL", "sam@owner.example.com");
      await watch();
      await comesBack();
      later(24.1 * HOUR);
      await watch();
      expect(last()).toMatchObject({ to: ["sam@owner.example.com"], subject: TEST, text: expect.stringContaining("There is nothing to do.") });
    });
    test("the health address leaves it out, also while it is being retried, but not the first email to an address", async () => {
      const health = () => undelivered(new Date(), { forHealth: true });
      await failLead();
      await watch();
      await comesBack();
      expect(await health()).toMatchObject({ problem: "BOUNCED" });
      await prisma.lead.deleteMany();
      await prisma.trouble.deleteMany();
      later(24.1 * HOUR);
      provider.before = () => {
        throw new EmailFailure("resend_422");
      };
      await consoleOf(async () => {
        for (let i = 0; i < 24; i++) {
          await watch();
          expect(await health()).toBeNull();
          later(5 * MINUTE);
        }
      });
      expect(provider.requests.filter(({ subject }) => subject === TEST)).toHaveLength(6);
      vi.stubEnv("OWNER_ALERT_EMAIL", "sam@new.example.com");
      await consoleOf(() => watch());
      later(16 * MINUTE);
      expect(await health()).toMatchObject({ problem: "WAITING" });
    });
    test("not while something else is due, and not before an email has failed", async () => {
      await failLead();
      await watch();
      await comesBack();
      later(24.1 * HOUR);
      await failLead();
      expect(await watch()).toBe(1);
      expect(last().subject).not.toBe(TEST);
      later(5 * DAY);
      await watch();
      expect(subjects()).not.toContain(TEST);
    });
    test.each([["BOUNCED", 31], ["BOUNCED_OTHER", 1.5]] as const)("after %s the warning ages out, and the owner's page still says that nothing arrives", async (problem, days) => {
      await watch();
      const first = { kind: "OWNER" as const, subject: "s", text: "t", createdAt: new Date(), lastTriedAt: new Date(), sentAt: new Date(), failedAt: new Date(), sentTo: ownerAddressMark(), problem };
      await prisma.notice.create({ data: first });
      const isTested = async () => {
        await watch();
        await prisma.notice.updateMany({ where: { subject: TEST, failedAt: null }, data: { failedAt: new Date(), problem } });
      };
      for (let day = 0; day < days; day++) {
        later(24.1 * HOUR);
        await isTested();
      }
      const shown = await page();
      expect(shown).not.toContain("Your alerts don't arrive");
      expect(shown).toContain("Your alerts may not arrive");
      expect(shown).toContain("We send a test there once a day until one arrives");
      expect(shown).not.toContain("is on its way");
      expect((await undelivered(new Date(), { forHealth: true }))).toBeNull(); // the health address
    });
    test("to a new address there is none: that one is told that alerts go there now", async () => {
      await failLead();
      await watch();
      await comesBack();
      vi.stubEnv("OWNER_ALERT_EMAIL", "sam@new.example.com");
      later(25 * HOUR);
      await prisma.trouble.deleteMany();
      await prisma.lead.deleteMany();
      await watch();
      expect(last().subject).toBe("Alerts now go to this address");
    });
  });

  test("a bounce that is only for now counts for 24 hours", async () => {
    await allWell();
    const sent = { subject: "s", text: "t", lastTriedAt: new Date(), sentAt: new Date(), failedAt: new Date(), problem: "BOUNCED_OTHER" as const };
    await prisma.notice.create({ data: { ...sent, kind: "OWNER" } });
    later(23.9 * HOUR);
    expect(await page()).toContain("Your alerts don't arrive");
    later(0.2 * HOUR);
    expect(await page()).not.toContain("Your alerts don't arrive");
  });
});

describe("reports about emails", () => {
  beforeEach(() => {
    vi.stubEnv("NODE_ENV", "production");
  });
  test.each([undefined, "", "whsec_c2hvcnQ="])("with the secret %j the owner's page says in production that nobody hears of lost emails", async (secret) => {
    await allWell();
    vi.stubEnv("RESEND_WEBHOOK_SECRET", secret as string);
    expect(await page()).toContain("RESEND_WEBHOOK_SECRET");
    vi.stubEnv("RESEND_WEBHOOK_SECRET", WEBHOOK_SECRET);
    expect(await page()).not.toContain("RESEND_WEBHOOK_SECRET");
    vi.stubEnv("RESEND_WEBHOOK_SECRET", secret as string);
    vi.stubEnv("NODE_ENV", "test");
    expect(await page()).not.toContain("RESEND_WEBHOOK_SECRET");
  });
});

describe("without an address", () => {
  test.each(["", "TODO", " , "])("%j: nothing is sent, and in production the owner's page says that nobody is alerted", async (address) => {
    vi.stubEnv("OWNER_ALERT_EMAIL", address);
    await allWell();
    await failLead();
    expect(await watch()).toBe(0);
    expect(await prisma.notice.count({ where: NOT_OLD })).toBe(0);
    expect(await page()).not.toContain("Nobody gets an email");
    vi.stubEnv("NODE_ENV", "production");
    expect(await page()).toContain("Nobody gets an email");
    vi.stubEnv("OWNER_ALERT_EMAIL", "sam@owner.example.com");
    expect(await page()).not.toContain("Nobody gets an email");
  });
  test("one bad address doesn't keep the email from the good one", async () => {
    vi.stubEnv("OWNER_ALERT_EMAIL", "nonsense, sam@owner.example.com");
    await failLead();
    expect(await watch()).toBe(1);
    expect(last().to).toEqual(["sam@owner.example.com"]);
  });
});
