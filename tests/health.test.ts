import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { NextRequest } from "next/server";
import { prisma } from "@/db/client";
import { noteProblem } from "@/leads/bounce";
import { resetDb } from "./helpers/db";
import { hang } from "./helpers/email";
import { consoleOf } from "./helpers/request";

const MINUTE = 60_000;
const ago = (ms: number) => new Date(Date.now() - ms);
let GET: typeof import("@/app/api/health/route").GET;
const ask = (headers: Record<string, string> = { "x-platform-path": "/api/health" }) =>
  GET(new NextRequest("https://app.platform.example.com/api/health", { headers }));
const jobRan = (msAgo: number, name = "retry-leads") => prisma.jobRun.create({ data: { name, lastSuccessAt: new Date(Date.now() - msAgo) } });

beforeEach(async () => {
  await resetDb();
  // Its short memory starts empty, as on a new server.
  vi.resetModules();
  ({ GET } = await import("@/app/api/health/route"));
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

async function expectAnswer(status: number) {
  const response = await ask();
  expect(response.status).toBe(status);
  expect(await response.text()).toBe("");
  expect(response.headers.get("cache-control")).toBe("no-store");
}

test("200 while the retry job works", async () => {
  await jobRan(4.9 * MINUTE);
  await expectAnswer(200);
});

test.each([["succeeded more than 5 minutes ago", 5.1 * MINUTE], ["never succeeded", null]])("503 if the retry job %s", async (_, msAgo) => {
  await jobRan(0, "import-inventory");
  if (msAgo) await jobRan(msAgo);
  await expectAnswer(503);
});

test.each([
  ["8 minutes ago and a lead was done a moment ago", 8, 0.5, 200],
  ["8 minutes ago and nothing has moved for 2 minutes", 8, 2, 503],
  ["11 minutes ago, however busy the runs are", 11, 0, 503],
])("a run that takes long: the last success was %s", async (_, success, progress, status) => {
  await prisma.jobRun.create({ data: { name: "retry-leads", lastSuccessAt: ago(success * MINUTE), progressAt: ago(progress * MINUTE) } });
  await expectAnswer(status);
});

describe("when the owner can't be told", () => {
  const notice = (extra: object) =>
    prisma.notice.create({ data: { kind: "OWNER", subject: "s", text: "t", createdAt: ago(2 * MINUTE), lastTriedAt: ago(2 * MINUTE), sentAt: ago(2 * MINUTE), emailId: "o-1", ...extra } });
  const cameBack = () => consoleOf(() => noteProblem({ problem: "BOUNCED", emailId: "o-1", tag: null }));
  beforeEach(() => jobRan(0));

  test("503 after an alert came back, until a later one went out", async () => {
    await notice({});
    await cameBack();
    await expectAnswer(503);
    await notice({ emailId: "o-2", sentAt: new Date(Date.now() + 1000) });
    vi.useFakeTimers({ toFake: ["Date"], now: Date.now() + 5_001 });
    await expectAnswer(200);
  });
  test("503 for at most 24 hours", async () => {
    await notice({});
    await cameBack();
    vi.useFakeTimers({ toFake: ["Date"], now: Date.now() + 24.1 * 60 * MINUTE });
    await prisma.jobRun.updateMany({ data: { lastSuccessAt: new Date() } });
    await expectAnswer(200);
  });
  test("200 once the owner's address was changed, as that one says nothing about the new one", async () => {
    vi.stubEnv("OWNER_ALERT_EMAIL", "sam@new.example.com");
    await notice({ sentTo: "none" });
    await cameBack();
    await expectAnswer(200);
    vi.unstubAllEnvs();
  });
  test("503 while one has been waiting for more than 15 minutes, not before", async () => {
    const { id } = await notice({ createdAt: ago(14 * MINUTE), sentAt: null, nextAttemptAt: new Date() });
    await expectAnswer(200);
    await prisma.notice.update({ where: { id }, data: { createdAt: ago(15.1 * MINUTE) } });
    vi.useFakeTimers({ toFake: ["Date"], now: Date.now() + 5_001 });
    await expectAnswer(503);
  });
  test("503 after the email about held leads came back: it goes to the same address", async () => {
    await notice({ kind: "HELD", dealerSlug: "aamotorpdx" });
    await cameBack();
    await expectAnswer(503);
  });
});

test("503 if the database fails, and the log has only a code", async () => {
  await jobRan(0);
  vi.spyOn(prisma.jobRun, "findUnique").mockRejectedValue(Object.assign(new Error("secret"), { code: "P1001" }));
  const output = await consoleOf(() => expectAnswer(503));
  expect(output).toContain("P1001");
  expect(output).not.toContain("secret");
});

test("503 within 5 seconds if the database says nothing", async () => {
  vi.spyOn(prisma.jobRun, "findUnique").mockReturnValue(hang() as never);
  const start = Date.now();
  await consoleOf(() => expectAnswer(503));
  expect(Date.now() - start).toBeLessThan(5_000);
}, 10_000);

test("however many ask, the database is asked once in 5 seconds", async () => {
  await jobRan(0);
  const query = vi.spyOn(prisma.jobRun, "findUnique");
  const answers = await Promise.all(Array.from({ length: 200 }, () => ask()));
  expect(new Set(answers.map(({ status }) => status))).toEqual(new Set([200]));
  await ask();
  expect(query).toHaveBeenCalledTimes(1);
  vi.useFakeTimers({ toFake: ["Date"], now: Date.now() + 5_001 });
  await ask();
  expect(query).toHaveBeenCalledTimes(2);
});

test("on any other host there is no such address, and nothing is asked", async () => {
  const query = vi.spyOn(prisma.jobRun, "findUnique");
  expect((await ask({})).status).toBe(404);
  expect(query).not.toHaveBeenCalled();
});
