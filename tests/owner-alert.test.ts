import { inspect } from "node:util";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { prisma } from "@/db/client";
import { EmailFailure, setEmailTransport } from "@/leads/email";
import { checkForTrouble } from "@/watch/owner-alert";
import { sendDueNotices } from "@/leads/notice";
import type { JobName } from "@/watch/jobs";
import { TEST_KEY } from "./helpers/credit";
import { resetDb } from "./helpers/db";
import { FakeProvider } from "./helpers/email";
import { makeApplication, makeLead } from "./helpers/leads";
import { consoleOf, fakeRequest } from "./helpers/request";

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
const imported = (ok: boolean, startedAt = new Date()) =>
  prisma.importRun.create({ data: { dealerSlug: SLUG, ok, startedAt, rows: 1, added: 0, updated: 0, sold: 0, error: ok ? null : "NoSuchKey" } });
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
const failLead = (extra: Parameters<typeof makeLead>[0] = {}) => makeLead({ createdAt: new Date(), adfProblem: "BOUNCED", failedAt: new Date(), ...extra });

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
    await prisma.lead.update({ where: { id: lead.id }, data: { failedAt: new Date() } });
    later(HOUR);
    await watch();
    await watch();
    expect(provider.requests).toHaveLength(2);
    expect(last().text).toMatch(/STILL/);
    later(22 * HOUR);
    await watch();
    expect(provider.requests).toHaveLength(2);
    // Over: nothing has failed for 24 hours.
    later(1.1 * HOUR);
    await watch();
    later(5 * DAY);
    await watch();
    expect(provider.requests).toHaveLength(3);
    expect(last().text).toMatch(/OVER/);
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
    const lead = await failLead();
    for (let minute = 0; minute < 10 * 60; minute++) {
      await prisma.lead.update({ where: { id: lead.id }, data: { adfProblem: minute % 4 < 2 ? "BOUNCED" : null } });
      if (minute % 30 === 0) await allWell();
      await watch({ jobs: minute % 5 === 0 });
      later(MINUTE);
    }
    expect(provider.requests.length).toBeGreaterThan(1);
    expect(provider.requests.length).toBeLessThanOrEqual(10);
  }, 120_000);

  test("a short spell is one email at its start and one an hour later", async () => {
    const lead = await failLead();
    await watch();
    later(MINUTE);
    await prisma.lead.update({ where: { id: lead.id }, data: { adfProblem: null } });
    for (let i = 0; i < 58; i += 10) {
      await watch();
      later(10 * MINUTE);
    }
    await watch();
    later(DAY);
    await watch();
    expect(subjects()).toEqual(["A&A MOTOR PDX: a lead didn't reach DealerCenter", "Over: leads reach DealerCenter again (A&A MOTOR PDX)"]);
  });

  test("several at once go into one email", async () => {
    await failLead({ replyProblem: "BOUNCED" });
    await imported(false);
    for (const name of ["retry-leads", "import-inventory", "purge-pii"] as const) await jobRan(name);
    await watch({ jobs: false });
    expect(provider.delivered).toHaveLength(1);
    expect(last().subject).toBe("3 things need your attention");
    for (const part of [/1 reply/, /1 lead/, /import/]) expect(last().text).toMatch(part);
  });
});

describe("what counts", () => {
  const starts = async (part: RegExp) => {
    await watch();
    expect(provider.delivered).toHaveLength(1);
    expect(last().text).toMatch(part);
    return last();
  };

  test("a lead whose emails are late, until they are out", async () => {
    const lead = await makeLead({ createdAt: ago(4 * MINUTE), replyStatus: "PENDING", replySentAt: null });
    await starts(/hasn't gone out/);
    await prisma.lead.update({ where: { id: lead.id }, data: { replyStatus: "SENT", replySentAt: new Date() } });
    later(HOUR);
    await watch();
    expect(last().text).toMatch(/OVER/);
  });
  test.each([
    ["reply", { replyProblem: "BOUNCED" }, /1 reply/],
    ["reply that was given up", { replyStatus: "FAILED", replySentAt: null }, /1 reply/],
    ["DealerCenter email", { adfStatus: "FAILED" }, /1 lead didn't reach DealerCenter/],
    ["alert", { alertProblem: "COMPLAINED" }, /1 alert/],
  ] as const)("a failed %s, for 24 hours", async (_, extra, part) => {
    await failLead({ adfProblem: null, ...extra });
    await starts(part);
    later(24.1 * HOUR);
    await watch();
    expect(provider.delivered).toHaveLength(2);
    expect(last().text).toMatch(/OVER/);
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
  test("overdue deletions", async () => {
    await makeApplication({ app: { purgeAfter: ago(27 * HOUR) } });
    expect((await starts(/should have been deleted/)).text).not.toMatch(/testy|McSample/i);
  });
  test("refused forms from 20 in an hour, also across the full hour", async () => {
    const row = { dealerSlug: SLUG, rule: "BUSY" as const };
    await prisma.refusedForms.create({ data: { ...row, hour: ago(HOUR), forms: 12 } });
    await prisma.refusedForms.create({ data: { ...row, hour: new Date(), forms: 7 } });
    await watch();
    expect(provider.requests).toEqual([]);
    await prisma.refusedForms.updateMany({ where: { hour: new Date() }, data: { forms: 8 } });
    await starts(/20 forms/);
  });
  test("held leads alone don't: the dealer has an email for those", async () => {
    await makeLead({ heldReason: "TOO_FAST", replyStatus: "PENDING", replySentAt: null, adfStatus: "PENDING", dealerAlertStatus: "PENDING", createdAt: ago(HOUR) });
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
  test("a job that never worked", async () => {
    await imported(true);
    await jobRan("retry-leads");
    await jobRan("import-inventory");
    await watch({ jobs: false });
    expect(last().text).toMatch(/deletes old/);
  });

  test("the same troubles make the owner's page say that something is wrong, the jobs included", async () => {
    const page = async () => inspect(await AdminPage(), { depth: null }).replace(/\s+/g, " ");
    await allWell();
    expect(await page()).toContain("running fine");
    await jobRan("retry-leads", ago(6 * MINUTE));
    expect(await page()).not.toContain("running fine");
    expect(await page()).toMatch(/sends unfinished emails/);
    await allWell();
    await prisma.refusedForms.create({ data: { dealerSlug: SLUG, rule: "BUSY", hour: new Date(), forms: 20 } });
    expect(await page()).toMatch(/1 dealer needs attention|needs attention/);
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
    await prisma.notice.updateMany({ data: { sentAt: null, nextAttemptAt: ago(1) } });
    await prisma.trouble.updateMany({ data: { toldOn: false, toldAt: null, noticeId: (await prisma.notice.findFirstOrThrow()).id } });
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
    await failLead({ adfProblem: null, replyProblem: "BOUNCED" });
    await watch();
    expect(provider.requests).toHaveLength(1);
    later(MINUTE);
    await watch();
    expect(provider.requests[1]).toEqual(provider.requests[0]);
    later(MINUTE);
    await watch();
    expect(subjects()).toEqual(["A&A MOTOR PDX: a lead didn't reach DealerCenter", "A&A MOTOR PDX: a reply didn't reach a shopper"]);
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
  expect(await prisma.notice.count()).toBe(0);
});

describe("without an address", () => {
  const page = async () => inspect(await AdminPage(), { depth: null }).replace(/\s+/g, " ");
  test.each(["", "TODO", " , "])("%j: nothing is sent, and in production the owner's page says that nobody is alerted", async (address) => {
    vi.stubEnv("OWNER_ALERT_EMAIL", address);
    await failLead();
    expect(await watch()).toBe(0);
    expect(await prisma.notice.count()).toBe(0);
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
