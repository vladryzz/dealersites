import { randomUUID } from "node:crypto";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { prisma } from "@/db/client";
import type { WebsiteState } from "@/generated/prisma/client";
import { isPaused, readAccount, tryReadAccount } from "@/dealers/website-state";
import { resetDb } from "./helpers/db";

// What a dealer's website state is, and how the middleware reads it without ever holding a page up.

const T0 = 1_000_000;
const slugs = () => `dealer-${randomUUID().slice(0, 8)}`;
const set = (dealerSlug: string, websiteState: WebsiteState) =>
  prisma.dealerAccount.upsert({ where: { dealerSlug }, create: { dealerSlug, websiteState }, update: { websiteState } });
let logged: ReturnType<typeof vi.spyOn>;

beforeEach(async () => {
  await resetDb();
  logged = vi.spyOn(console, "error").mockImplementation(() => {});
});
afterEach(() => vi.restoreAllMocks());

describe("readAccount", () => {
  test("a dealer without a row is active", async () => {
    expect(await readAccount("aamotorpdx")).toEqual({ state: "ACTIVE", since: null });
  });

  test("a dealer with a row has its state and the time of the change", async () => {
    const slug = slugs();
    const row = await set(slug, "PAYMENT_DUE");
    expect(await readAccount(slug)).toEqual({ state: "PAYMENT_DUE", since: row.since });
  });
});

describe("tryReadAccount", () => {
  test("says what readAccount says", async () => {
    const slug = slugs();
    const row = await set(slug, "PAUSED");
    expect(await tryReadAccount(slug)).toEqual({ state: "PAUSED", since: row.since });
    expect(logged).not.toHaveBeenCalled();
  });

  test("is null when the database refuses, with only a short code in the log", async () => {
    vi.spyOn(prisma.dealerAccount, "findUnique").mockRejectedValueOnce(Object.assign(new Error("secret words"), { code: "P2021" }));
    expect(await tryReadAccount(slugs())).toBeNull();
    expect(logged.mock.calls).toEqual([["Website state not read", { code: "P2021" }]]);
  });

  test("waits a second at most, and what comes later does no harm", async () => {
    const unhandled = vi.fn();
    process.on("unhandledRejection", unhandled);
    let fail!: (error: Error) => void;
    vi.spyOn(prisma.dealerAccount, "findUnique").mockReturnValueOnce(new Promise((_, reject) => (fail = reject)) as never);
    const start = performance.now();
    expect(await tryReadAccount(slugs())).toBeNull();
    expect(performance.now() - start).toBeGreaterThan(900);
    expect(logged.mock.calls).toEqual([["Website state not read", { code: "timeout" }]]);
    fail(new Error("late"));
    await new Promise((resolve) => setTimeout(resolve, 20));
    process.off("unhandledRejection", unhandled);
    expect(unhandled).not.toHaveBeenCalled();
  });
});

describe("isPaused", () => {
  test("only PAUSED is paused", async () => {
    const answers: Record<string, boolean> = {};
    for (const state of ["ACTIVE", "PAYMENT_DUE", "PAUSED"] as const) {
      const slug = slugs();
      await set(slug, state);
      answers[state] = await isPaused(slug, T0);
    }
    expect(answers).toEqual({ ACTIVE: false, PAYMENT_DUE: false, PAUSED: true });
  });

  test("a dealer without a row is not paused", async () => {
    expect(await isPaused(slugs(), T0)).toBe(false);
  });

  test("a change is seen after 15 seconds", async () => {
    const slug = slugs();
    const ask = vi.spyOn(prisma.dealerAccount, "findUnique");
    expect(await isPaused(slug, T0)).toBe(false);
    await set(slug, "PAUSED");
    expect(await isPaused(slug, T0 + 14_999)).toBe(false);
    expect(ask).toHaveBeenCalledTimes(1);
    expect(await isPaused(slug, T0 + 15_001)).toBe(true);
    expect(ask).toHaveBeenCalledTimes(2);
  });

  test("one dealer's state says nothing about another's", async () => {
    const [paused, open] = [slugs(), slugs()];
    await set(paused, "PAUSED");
    expect(await isPaused(paused, T0)).toBe(true);
    expect(await isPaused(open, T0)).toBe(false);
  });

  test("many requests at once ask the database once", async () => {
    const slug = slugs();
    await set(slug, "PAUSED");
    const ask = vi.spyOn(prisma.dealerAccount, "findUnique");
    const answers = await Promise.all(Array.from({ length: 20 }, () => isPaused(slug, T0)));
    expect(answers).toEqual(Array(20).fill(true));
    expect(ask).toHaveBeenCalledTimes(1);
  });

  describe.each([
    ["fails", "P1001", 0, () => Promise.reject(Object.assign(new Error("password=hunter2 refused"), { code: "P1001" }))],
    ["hangs", "timeout", 1_000, () => new Promise<never>(() => {})],
  ])("a database that %s", (_, code, failsAfter, query) => {
    const breaks = () => vi.spyOn(prisma.dealerAccount, "findUnique").mockImplementation(query as never);

    test.each([true, false])("leaves the website as it was last known (paused: %s)", async (paused) => {
      const slug = slugs();
      await set(slug, paused ? "PAUSED" : "ACTIVE");
      expect(await isPaused(slug, T0)).toBe(paused);
      breaks();
      const started = Date.now();
      expect(await isPaused(slug, T0 + 20_000)).toBe(paused);
      expect(Date.now() - started).toBeLessThan(1_200);
    });

    test("leaves a website never asked about open, and says so with a short code only", async () => {
      breaks();
      const started = Date.now();
      expect(await isPaused(slugs(), T0)).toBe(false);
      expect(Date.now() - started).toBeLessThan(1_200);
      expect(logged.mock.calls).toEqual([["Website state not read", { code }]]);
    });

    test("is not asked again for 5 seconds after the failure, then is", async () => {
      const slug = slugs();
      const ask = breaks();
      await isPaused(slug, T0);
      await isPaused(slug, T0 + failsAfter + 4_900);
      expect(ask).toHaveBeenCalledTimes(1);
      await isPaused(slug, T0 + failsAfter + 5_200);
      expect(ask).toHaveBeenCalledTimes(2);
    });
  });

  test("an answer that comes late updates what is remembered, without an unhandled rejection", async () => {
    const slug = slugs();
    let late!: (row: { websiteState: WebsiteState }) => void;
    vi.spyOn(prisma.dealerAccount, "findUnique").mockReturnValueOnce(new Promise((resolve) => (late = resolve)) as never);
    expect(await isPaused(slug, T0)).toBe(false);
    late({ websiteState: "PAUSED" });
    await new Promise((resolve) => setTimeout(resolve, 10));
    vi.mocked(prisma.dealerAccount.findUnique).mockRejectedValue(new Error("away"));
    expect(await isPaused(slug, T0 + 6_000)).toBe(true);
  });

  test("a late failure is no unhandled rejection", async () => {
    const unhandled = vi.fn();
    process.on("unhandledRejection", unhandled);
    let fail!: (error: Error) => void;
    vi.spyOn(prisma.dealerAccount, "findUnique").mockReturnValueOnce(new Promise((_, reject) => (fail = reject)) as never);
    await isPaused(slugs(), T0);
    fail(new Error("late"));
    await new Promise((resolve) => setTimeout(resolve, 20));
    process.off("unhandledRejection", unhandled);
    expect(unhandled).not.toHaveBeenCalled();
  });

  test("an older answer never overwrites a newer one", async () => {
    const slug = slugs();
    let older!: (row: { websiteState: WebsiteState }) => void;
    const ask = vi.spyOn(prisma.dealerAccount, "findUnique");
    ask.mockReturnValueOnce(new Promise((resolve) => (older = resolve)) as never);
    expect(await isPaused(slug, T0)).toBe(false); // the first question times out
    await set(slug, "ACTIVE");
    expect(await isPaused(slug, T0 + 7_000)).toBe(false); // a newer question is answered
    older({ websiteState: "PAUSED" }); // the first answer comes at last
    await new Promise((resolve) => setTimeout(resolve, 10));
    expect(await isPaused(slug, T0 + 8_000)).toBe(false);
  });

  test("a late answer counts although a newer question failed", async () => {
    const slug = slugs();
    let late!: (row: { websiteState: WebsiteState }) => void;
    const ask = vi.spyOn(prisma.dealerAccount, "findUnique");
    ask.mockReturnValueOnce(new Promise((resolve) => (late = resolve)) as never);
    expect(await isPaused(slug, T0)).toBe(false); // the first question times out
    ask.mockRejectedValueOnce(new Error("away"));
    expect(await isPaused(slug, T0 + 7_000)).toBe(false); // a newer one fails
    late({ websiteState: "PAUSED" });
    await new Promise((resolve) => setTimeout(resolve, 10));
    expect(await isPaused(slug, T0 + 8_000)).toBe(true);
    expect(ask).toHaveBeenCalledTimes(2);
  });

  test("a question that timed out and then fails too doesn't put the next one off any longer", async () => {
    const slug = slugs();
    let fail!: (error: Error) => void;
    const ask = vi.spyOn(prisma.dealerAccount, "findUnique");
    ask.mockReturnValueOnce(new Promise((_, reject) => (fail = reject)) as never);
    await isPaused(slug, T0);
    await new Promise((resolve) => setTimeout(resolve, 500));
    fail(new Error("late"));
    await new Promise((resolve) => setTimeout(resolve, 10));
    await isPaused(slug, T0 + 6_200);
    expect(ask).toHaveBeenCalledTimes(2);
  });
});

describe("without DATABASE_URL", () => {
  beforeEach(() => {
    vi.resetModules();
    vi.stubGlobal("prisma", undefined);
    vi.stubEnv("DATABASE_URL", "");
  });
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
    vi.resetModules();
  });

  test("the database can't be asked, so websites are open, and no other address needs it", async () => {
    const { NextRequest } = await import("next/server");
    const { middleware } = await import("@/middleware");
    const ask = async (host: string, path = "/") => (await middleware(new NextRequest(`http://${host}${path}`, { headers: { host } }))).status;
    expect(await ask("unknown.localhost:3000")).toBe(404);
    expect(await ask("app.localhost:3000", "/api/health")).toBe(200);
    expect(logged).not.toHaveBeenCalled();
    expect(await ask("aamotorpdx.localhost:3000")).toBe(200);
    expect(logged).toHaveBeenCalledExactlyOnceWith("Website state not read", { code: "Error" });
  });
});
