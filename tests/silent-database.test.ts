import { randomUUID } from "node:crypto";
import { afterAll, afterEach, beforeAll, beforeEach, expect, test, vi } from "vitest";
import type { PrismaClient } from "@/generated/prisma/client";
import type { SentForm } from "@/leads/save";
import { resetDb } from "./helpers/db";
import { FakeProvider } from "./helpers/email";
import { startProxy } from "./helpers/silent-proxy";

// Open connections that go dead without being closed, as in a failover: nobody says so, an answer just never comes.

const tasks = vi.hoisted(() => [] as (() => Promise<unknown>)[]);
vi.mock("next/server", async (original) => ({ ...(await original<object>()), after: (task: () => Promise<unknown>) => void tasks.push(task) }));
vi.mock("@/dealers/aamotorpdx", async (original) => {
  const { aamotorpdx } = await original<typeof import("@/dealers/aamotorpdx")>();
  const dealercenter = { ...aamotorpdx.dealercenter, leadEmail: "adf@dealercenter.example.com" };
  return { aamotorpdx: { ...aamotorpdx, dealercenter } };
});

const SECOND = 1000;
const direct = process.env.DATABASE_URL!;
const provider = new FakeProvider();
let proxy: Awaited<ReturnType<typeof startProxy>>;
let prisma: PrismaClient;
let save: typeof import("@/leads/save");
let processLead: typeof import("@/leads/process").processLead;
let dealer: SentForm["dealer"];

beforeAll(async () => {
  proxy = await startProxy(direct);
  // The app as it starts on a server, with its own connections.
  vi.resetModules();
  vi.stubEnv("DATABASE_URL", proxy.url);
  vi.stubEnv("PLATFORM_SENDING_DOMAIN", "platform.example.com");
  delete (globalThis as { prisma?: unknown }).prisma;
  ({ prisma } = await import("@/db/client"));
  save = await import("@/leads/save");
  ({ processLead } = await import("@/leads/process"));
  dealer = (await import("@/dealers")).getDealer("aamotorpdx");
  (await import("@/leads/email")).setEmailTransport(provider.send);
});
beforeEach(async () => {
  await resetDb(direct);
  tasks.length = 0;
  provider.requests = [];
  provider.delivered = [];
  provider.after = () => {};
  vi.spyOn(console, "error").mockImplementation(() => {});
  vi.spyOn(console, "warn").mockImplementation(() => {});
});
afterEach(() => void vi.restoreAllMocks());
afterAll(async () => {
  proxy.stop();
  await prisma.$disconnect().catch(() => {});
  vi.unstubAllEnvs();
});

const person = { type: "CONTACT" as const, firstName: "Testy", lastName: "McSample" };
const form = (extra: Partial<SentForm> = {}): SentForm => ({
  dealer, sentAt: new Date(), formKey: randomUUID(), contentHash: "h", email: `${randomUUID()}@example.com`, suspicion: null, visitorKey: null, ...extra,
});
const send = async (sent = form()) => (await save.saveOnce(sent, async () => person)).result;
const UNCONFIRMED = { ok: false, errors: { form: expect.stringMatching(/couldn't confirm that we got this.*again in a minute.*call us at \(503\)/) } };

/** Fails if it takes longer. */
const within = <T>(ms: number, work: Promise<T>): Promise<T> =>
  Promise.race([work, new Promise<never>((_resolve, reject) => setTimeout(() => reject(new Error(`No answer within ${ms} ms`)), ms))]);

test("forms that meet dead connections get an answer, and soon new leads are saved again", async () => {
  // Several open connections, all idle.
  await Promise.all(Array.from({ length: 5 }, () => prisma.$queryRaw`SELECT 1 AS one`));
  expect(proxy.open()).toBeGreaterThan(2);
  proxy.silence();
  const start = Date.now();
  const first = await within(10 * SECOND, Promise.all([send(), send(), send(), send()]));
  for (const result of first) expect(result).toEqual(UNCONFIRMED);

  while (!(await within(10 * SECOND, send())).ok) expect(Date.now() - start).toBeLessThan(12 * SECOND);
  expect(Date.now() - start).toBeLessThan(12 * SECOND);
  expect((await send()).ok).toBe(true);
  expect(await prisma.lead.count()).toBe(2);
}, 60 * SECOND);

test("the server has limits of its own in a transaction, and only there", async () => {
  // So a login and the email about held leads don't wait longer for a lock either.
  const limits = (db: Pick<PrismaClient, "$queryRaw">) => db.$queryRaw`
    SELECT current_setting('lock_timeout') AS lock, current_setting('statement_timeout') AS statement,
      current_setting('idle_in_transaction_session_timeout') AS idle`;
  const before = await limits(prisma);
  expect(await prisma.$transaction((tx) => limits(tx))).toEqual([{ lock: "3s", statement: "4500ms", idle: "20s" }]);
  expect(await limits(prisma)).toEqual(before);
});

test("a connection that dies while a lead is being saved: an answer in time, and sent again it is one lead", async () => {
  const sent = form();
  const { result } = await within(10 * SECOND, save.saveOnce(sent, async () => (proxy.silence(), person)));
  expect(result).toEqual(UNCONFIRMED);
  await within(10 * SECOND, Promise.all(tasks.map((task) => task())));
  const again = await within(10 * SECOND, send(sent));
  expect(again.ok).toBe(true);
  expect(await send(sent)).toEqual(again);
  expect(await prisma.lead.count()).toBe(1);
}, 60 * SECOND);

test.each([
  { name: "for a moment", down: false, requests: 1 },
  { name: "until the run is over", down: true, requests: 2 },
])("a database that dies $name after the lead was sent: DealerCenter gets it once, and the same text if it goes again", async ({ down, requests }) => {
  const car = { dealerSlug: "aamotorpdx", vin: "TESTVIN0000000001", stockNumber: "S1", year: 2020, make: "Honda", model: "Civic", trim: "EX", price: 18995, mileage: 42100, bodyType: "CAR" as const };
  const { id: vehicleId } = await prisma.vehicle.create({ data: car });
  const { id } = await prisma.lead.create({ data: { ...person, type: "VEHICLE", vehicleId, dealerSlug: "aamotorpdx", idempotencyKey: randomUUID(), email: "testy@example.com" } });
  provider.after = () => void proxy.silence({ down });
  await within(40 * SECOND, processLead(id));
  expect(provider.steps).toEqual(["adf"]);

  // The database is back, the feed has changed the car, the lease passes, and the retry job comes.
  proxy.up();
  provider.after = () => {};
  await prisma.vehicle.update({ where: { id: vehicleId }, data: { trim: "Touring" } });
  await prisma.lead.updateMany({ where: { id, nextAttemptAt: { not: null } }, data: { nextAttemptAt: new Date(0) } });
  await processLead(id);
  expect(provider.steps).toEqual(["adf"]);
  expect(provider.requests).toHaveLength(requests);
  for (const request of provider.requests) expect(request).toEqual(provider.requests[0]);
  expect(await prisma.lead.findUniqueOrThrow({ where: { id } })).toMatchObject({ adfStatus: "SENT", nextAttemptAt: null });
}, 60 * SECOND);
