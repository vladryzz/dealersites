import { beforeEach, afterEach, expect, test, vi } from "vitest";
import { NextRequest } from "next/server";
import { prisma } from "@/db/client";
import { resetDb } from "./helpers/db";
import { hang } from "./helpers/email";
import { consoleOf } from "./helpers/request";

const MINUTE = 60_000;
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
