import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { NextRequest } from "next/server";
import vercel from "../vercel.json";
import { consoleOf } from "./helpers/request";

const retryDueLeads = vi.fn<(...args: unknown[]) => Promise<number>>(async () => 3);
const order: string[] = [];
const step = <T>(name: string, answer: T) => vi.fn<(...args: unknown[]) => Promise<T>>(async () => (order.push(name), answer));
const queueHeldNotices = step("held", undefined);
const checkForTrouble = step("check", true);
const recordSuccess = step("success", undefined);
const noteProgress = vi.fn(async () => {});
const sendDueNotices = step("send", 1);
vi.mock("@/leads/retry", () => ({ retryDueLeads: (...args: unknown[]) => (order.push("leads"), retryDueLeads(...args)) }));
const forgetVisitors = vi.fn(async () => 7);
vi.mock("@/visitor/forget", () => ({ forgetVisitors }));
vi.mock("@/leads/held-notice", () => ({ queueHeldNotices }));
vi.mock("@/leads/notice", () => ({ sendDueNotices }));
vi.mock("@/watch/owner-alert", () => ({ checkForTrouble }));
const testScanStorage = step("storage", undefined);
vi.mock("@/watch/storage-test", () => ({ testScanStorage }));
vi.mock("@/watch/jobs", () => ({ recordSuccess, noteProgress }));
const { GET, maxDuration } = await import("@/app/api/cron/retry-leads/route");

const call = (auth?: string) =>
  GET(new NextRequest("http://cron.example.com/api/cron/retry-leads", { headers: auth ? { authorization: auth } : {} }));

beforeEach(() => {
  vi.clearAllMocks();
  order.length = 0;
  vi.stubEnv("CRON_SECRET", "s3cret-value");
});
afterEach(() => vi.unstubAllEnvs());

test("refuses a request without the bearer secret, or when none is set", async () => {
  for (const auth of [undefined, "Bearer wrong", "s3cret-value"]) expect((await call(auth)).status).toBe(401);
  vi.stubEnv("CRON_SECRET", "");
  expect((await call("Bearer ")).status).toBe(401);
  expect(order).toEqual([]);
});

test("retries the due leads first, then looks for trouble and notes its success, and sends emails last", async () => {
  const response = await call("Bearer s3cret-value");
  expect(response.status).toBe(200);
  expect(await response.json()).toEqual({ leads: 3, notices: 1, visitorKeys: 7 });
  expect(order).toEqual(["leads", "held", "check", "success", "send", "storage"]);
  expect(checkForTrouble).toHaveBeenCalledWith({ ranNow: "retry-leads" });
  expect(recordSuccess).toHaveBeenCalledWith("retry-leads");
});

test("a long run notes after each lead and each email that it is still working", async () => {
  await call("Bearer s3cret-value");
  const [onLead, onEmail] = [retryDueLeads.mock.calls[0][0], sendDueNotices.mock.calls[0][1]] as (() => Promise<void>)[];
  await onLead();
  await onEmail();
  expect(noteProgress.mock.calls).toEqual([["retry-leads"], ["retry-leads"]]);
});

test("no email is started so late that the host would stop the run in the middle", async () => {
  const start = Date.now();
  await call("Bearer s3cret-value");
  const until = sendDueNotices.mock.calls[0][0] as number;
  expect(until + 20_000).toBeLessThanOrEqual(start + maxDuration * 1000 + 1_000);
});

test("leads that can't be retried are no success, and the owner can still be told", async () => {
  retryDueLeads.mockRejectedValueOnce(Object.assign(new Error("testy@example.com"), { code: "P2024" }));
  const output = await consoleOf(async () => {
    const response = await call("Bearer s3cret-value");
    expect(response.status).toBe(500);
  });
  expect(order).toEqual(["leads", "held", "check", "send", "storage"]);
  expect(checkForTrouble).toHaveBeenCalledWith({});
  expect(output).toContain("P2024");
  expect(output).not.toContain("testy");
});

test("a check that fails is no success either: else nobody would learn that nobody is watching", async () => {
  checkForTrouble.mockResolvedValueOnce(false);
  expect((await call("Bearer s3cret-value")).status).toBe(500);
  expect(recordSuccess).not.toHaveBeenCalled();
  expect(sendDueNotices).toHaveBeenCalled();
});

test("a failure to forget visitors stops nothing and logs a code", async () => {
  forgetVisitors.mockRejectedValueOnce(Object.assign(new Error("203.0.113.10"), { code: "P1001" }));
  const output = await consoleOf(async () => {
    const response = await call("Bearer s3cret-value");
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ leads: 3, notices: 1, visitorKeys: null });
  });
  expect(output).toContain("P1001");
  expect(output).not.toContain("203.0.113");
});

test("the schedule has the retry every minute, the import every 3 hours and the purge once a day", () => {
  expect(vercel.crons).toEqual([
    { path: "/api/cron/retry-leads", schedule: "* * * * *" },
    { path: "/api/cron/import-inventory", schedule: "0 */3 * * *" },
    { path: "/api/cron/purge-pii", schedule: "0 9 * * *" },
  ]);
});
