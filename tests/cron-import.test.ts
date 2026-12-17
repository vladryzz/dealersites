import { readFileSync } from "node:fs";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { NextRequest } from "next/server";
import { prisma } from "@/db/client";
import { setEmailTransport } from "@/leads/email";
import { resetDb } from "./helpers/db";
import { FakeProvider } from "./helpers/email";
import { consoleOf } from "./helpers/request";

/** The text of a dealer's file. */
const getObjectText = vi.fn();
let changedAt: Date | null = null;
vi.mock("@/storage/bucket", () => ({ getFeedFile: async (key: string) => ({ text: await getObjectText(key), changedAt }) }));

const { GET } = await import("@/app/api/cron/import-inventory/route");

const sample = readFileSync(path.join(import.meta.dirname, "fixtures/dealercenter-sample.csv"), "utf8");
const call = (auth?: string) =>
  GET(new NextRequest("http://cron.example.com/api/cron/import-inventory", { headers: auth ? { authorization: auth } : {} }));

beforeEach(async () => {
  await resetDb();
  getObjectText.mockReset();
  vi.stubEnv("CRON_SECRET", "s3cret-value");
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe("GET /api/cron/import-inventory", () => {
  test("refuses a request without the bearer secret", async () => {
    expect((await call()).status).toBe(401);
    expect((await call("Bearer wrong")).status).toBe(401);
    expect((await call("s3cret-value")).status).toBe(401);
    expect(getObjectText).not.toHaveBeenCalled();
  });

  test("an unset or empty CRON_SECRET refuses everything", async () => {
    vi.stubEnv("CRON_SECRET", "");
    expect((await call("Bearer ")).status).toBe(401);
    expect((await call("Bearer")).status).toBe(401);
    vi.stubEnv("CRON_SECRET", undefined as unknown as string);
    expect((await call("Bearer undefined")).status).toBe(401);
    expect(getObjectText).not.toHaveBeenCalled();
  });

  test("imports each dealer's feed and summarizes per dealer", async () => {
    getObjectText.mockResolvedValue(sample);
    const res = await call("Bearer s3cret-value");
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.dealers).toEqual([
      expect.objectContaining({ dealer: "aamotorpdx", ok: true, added: 12, updated: 0, sold: 0, skipped: 0 }),
    ]);
    expect(await prisma.vehicle.count({ where: { status: "LISTED" } })).toBe(12);
  });

  test("notes how old each dealer's file is", async () => {
    getObjectText.mockResolvedValue(sample);
    changedAt = new Date("2026-12-16T10:00:00Z");
    await call("Bearer s3cret-value");
    changedAt = null;
    await call("Bearer s3cret-value");
    const runs = await prisma.importRun.findMany({ orderBy: { startedAt: "asc" } });
    expect(runs.map((run) => run.fileChangedAt)).toEqual([new Date("2026-12-16T10:00:00Z"), null]);
  });

  const lastSuccess = async () => (await prisma.jobRun.findUnique({ where: { name: "import-inventory" } }))?.lastSuccessAt ?? null;

  test("notes that it ran, also if a dealer's feed is broken: that is the dealer's own trouble", async () => {
    getObjectText.mockRejectedValue(new Error("NoSuchKey"));
    await call("Bearer s3cret-value");
    expect(Date.now() - (await lastSuccess())!.getTime()).toBeLessThan(5_000);
  });

  test("a run whose result couldn't be recorded is no success", async () => {
    getObjectText.mockRejectedValue(new Error("NoSuchKey"));
    vi.spyOn(prisma.importRun, "create").mockRejectedValueOnce(Object.assign(new Error("x"), { code: "P1001" }));
    await call("Bearer s3cret-value");
    expect(await lastSuccess()).toBeNull();
  });

  describe("watches the retry job", () => {
    const provider = new FakeProvider();
    beforeEach(() => {
      provider.delivered = [];
      setEmailTransport(provider.send);
      vi.stubEnv("OWNER_ALERT_EMAIL", "sam@owner.example.com");
      vi.stubEnv("PLATFORM_SENDING_DOMAIN", "platform.example.com");
      getObjectText.mockResolvedValue(sample);
    });
    afterEach(() => setEmailTransport(null));
    const stoppedFor = (minutes: number) =>
      prisma.jobRun.create({ data: { name: "retry-leads", lastSuccessAt: new Date(Date.now() - minutes * 60_000) } });

    test("a dead one is reported to the owner, although only this job runs", async () => {
      await stoppedFor(10);
      await call("Bearer s3cret-value");
      expect(provider.delivered).toHaveLength(1);
      expect(provider.delivered[0].text).toContain("sends unfinished emails");
    });

    test("a live one isn't", async () => {
      await stoppedFor(1);
      await call("Bearer s3cret-value");
      expect(JSON.stringify(provider.delivered)).not.toContain("sends unfinished emails");
    });

    test("cars are imported whatever happens to the watch", async () => {
      vi.spyOn(prisma.jobRun, "findMany").mockRejectedValue(Object.assign(new Error("x"), { code: "P1001" }));
      const output = await consoleOf(async () => expect((await (await call("Bearer s3cret-value")).json()).dealers[0].ok).toBe(true));
      expect(output).toContain("P1001");
    });
  });

  test("a missing file is recorded as a failed run and still answers", async () => {
    getObjectText.mockRejectedValue(new Error("NoSuchKey"));
    const res = await call("Bearer s3cret-value");
    expect(res.status).toBe(200);
    expect((await res.json()).dealers[0]).toMatchObject({ dealer: "aamotorpdx", ok: false });
    const run = await prisma.importRun.findFirstOrThrow();
    expect(run).toMatchObject({ dealerSlug: "aamotorpdx", ok: false, rows: 0 });
    expect(run.error).toContain("NoSuchKey");
    expect(run.finishedAt).not.toBeNull();
  });

  test("a bad CSV is recorded as a failed run and keeps inventory", async () => {
    getObjectText.mockResolvedValueOnce(sample);
    await call("Bearer s3cret-value");
    getObjectText.mockResolvedValueOnce("Foo,Bar\n1,2\n");
    const body = await (await call("Bearer s3cret-value")).json();
    expect(body.dealers[0].ok).toBe(false);
    expect(body.dealers[0].error).toMatch(/missing column/i);
    expect(await prisma.vehicle.count({ where: { status: "LISTED" } })).toBe(12);
    expect(await prisma.importRun.count({ where: { ok: false } })).toBe(1);
  });

  test("a rejected feed is reported as failed", async () => {
    getObjectText.mockResolvedValueOnce(sample);
    await call("Bearer s3cret-value");
    getObjectText.mockResolvedValueOnce(sample.split("\n").slice(0, 3).join("\n") + "\n");
    const body = await (await call("Bearer s3cret-value")).json();
    expect(body.dealers[0]).toMatchObject({ ok: false });
    expect(await prisma.vehicle.count({ where: { status: "LISTED" } })).toBe(12);
  });

  test("one dealer's failure does not stop the others", async () => {
    vi.resetModules();
    vi.doMock("@/dealers", async () => {
      const real = await vi.importActual<typeof import("@/dealers")>("@/dealers");
      const a = real.getDealer("aamotorpdx");
      const b = { ...a, slug: "second", dealercenter: { ...a.dealercenter, feedPath: "second.csv" } };
      return { ...real, allDealers: () => [{ ...a, dealercenter: { ...a.dealercenter, feedPath: "first.csv" } }, b] };
    });
    const { GET: GET2 } = await import("@/app/api/cron/import-inventory/route");
    getObjectText.mockImplementation(async (key: string) => {
      if (key === "first.csv") throw new Error("NoSuchKey");
      return sample;
    });
    const res = await GET2(
      new NextRequest("http://cron.example.com/api/cron/import-inventory", { headers: { authorization: "Bearer s3cret-value" } }),
    );
    const body = await res.json();
    expect(body.dealers.map((d: { dealer: string; ok: boolean }) => [d.dealer, d.ok])).toEqual([
      ["aamotorpdx", false],
      ["second", true],
    ]);
    expect(await prisma.vehicle.count({ where: { dealerSlug: "second", status: "LISTED" } })).toBe(12);
    vi.doUnmock("@/dealers");
  });
});
