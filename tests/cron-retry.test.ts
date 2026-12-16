import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { NextRequest } from "next/server";
import vercel from "../vercel.json";

const retryDueLeads = vi.fn(async () => 3);
const sendHeldNotices = vi.fn(async () => 1);
vi.mock("@/leads/retry", () => ({ retryDueLeads }));
vi.mock("@/leads/held-notice", () => ({ sendHeldNotices }));
const { GET } = await import("@/app/api/cron/retry-leads/route");

const call = (auth?: string) =>
  GET(new NextRequest("http://cron.example.com/api/cron/retry-leads", { headers: auth ? { authorization: auth } : {} }));

beforeEach(() => {
  retryDueLeads.mockClear();
  vi.stubEnv("CRON_SECRET", "s3cret-value");
});
afterEach(() => vi.unstubAllEnvs());

test("refuses a request without the bearer secret, or when none is set", async () => {
  for (const auth of [undefined, "Bearer wrong", "s3cret-value"]) expect((await call(auth)).status).toBe(401);
  vi.stubEnv("CRON_SECRET", "");
  expect((await call("Bearer ")).status).toBe(401);
  expect(retryDueLeads).not.toHaveBeenCalled();
  expect(sendHeldNotices).not.toHaveBeenCalled();
});

test("retries the due leads, then tells dealers about held ones, and says how many", async () => {
  const response = await call("Bearer s3cret-value");
  expect(response.status).toBe(200);
  expect(await response.json()).toEqual({ leads: 3, heldNotices: 1 });
});

test("the schedule has the retry every minute, the import every 3 hours and the purge once a day", () => {
  expect(vercel.crons).toEqual([
    { path: "/api/cron/retry-leads", schedule: "* * * * *" },
    { path: "/api/cron/import-inventory", schedule: "0 */3 * * *" },
    { path: "/api/cron/purge-pii", schedule: "0 9 * * *" },
  ]);
});
