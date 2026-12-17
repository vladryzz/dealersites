import { randomUUID } from "node:crypto";
import pg from "pg";
import { afterAll, beforeAll, beforeEach, expect, inject, test, vi } from "vitest";
import type { HoldReason, Prisma, PrismaClient } from "@/generated/prisma/client";
import type { VehicleInput } from "@/inventory/feed";
import type { SentForm } from "@/leads/save";
import { emptyTables } from "./helpers/check-database";
import { FakeProvider, stepOf } from "./helpers/email";

// Run by `pnpm check:database`. Every check starts the same work on several servers at the same time and
// counts exactly what came of it. Invented people only, and emails go to a stand-in.

vi.mock("next/server", async (original) => ({ ...(await original<object>()), after: () => {} }));
vi.mock("next/cache", () => ({ revalidatePath: () => {} }));
vi.mock("@/auth/session", async (original) => ({ ...(await original<object>()), currentUser: async () => OWNER }));
vi.mock("@/dealers/aamotorpdx", async (original) => {
  const { aamotorpdx } = await original<typeof import("@/dealers/aamotorpdx")>();
  const dealercenter = { ...aamotorpdx.dealercenter, leadEmail: "adf@dealercenter.example.com" };
  return { aamotorpdx: { ...aamotorpdx, dealercenter, notifyEmails: ["sales@dealer.example.com"] } };
});

const url = process.env.DATABASE_URL!;
const SLUG = "aamotorpdx";
const OWNER = { id: "owner", email: "sam@owner.example.com", role: "OWNER" as const, dealerSlug: null };
const provider = new FakeProvider();

/** The app as one more server runs it: modules, waiting lines and connections of its own. */
async function startServer(connections: number) {
  vi.resetModules();
  const prisma = (await import("@/db/connect")).connect(url, connections);
  (globalThis as unknown as { prisma?: PrismaClient }).prisma = prisma;
  const { setEmailTransport } = await import("@/leads/email");
  setEmailTransport(provider.send);
  const { getDealer } = await import("@/dealers");
  return {
    prisma,
    dealer: getDealer(SLUG),
    ...(await import("@/leads/save")),
    ...(await import("@/leads/process")),
    ...(await import("@/leads/held-notice")),
    ...(await import("@/leads/notice")),
    ...(await import("@/watch/owner-alert")),
    ...(await import("@/auth/limit")),
    ...(await import("@/inventory/import")),
    ...(await import("@/portal/owner-actions")),
  };
}
type Server = Awaited<ReturnType<typeof startServer>>;

let servers: Server[] = [];
let prisma: PrismaClient;

beforeAll(async () => {
  const isReal = inject("runsTogether");
  // One connection in all for such a server: it mixes up the answers to queries that arrive together.
  for (let i = 0; i < (isReal ? 4 : 1); i++) servers.push(await startServer(isReal ? 5 : 1));
  prisma = servers[0].prisma;
  // Opens all connections, so that the work below really starts at the same time.
  if (isReal) await Promise.all(servers.flatMap((server) => Array.from({ length: 5 }, () => server.prisma.$executeRaw`SELECT pg_sleep(0.5)`)));
});
beforeEach(async () => {
  await emptyTables(url);
  provider.requests = [];
  provider.delivered = [];
});
afterAll(async () => {
  await Promise.all(servers.map((server) => server.prisma.$disconnect().catch(() => {})));
  servers = [];
});

/** Does it `times` times at once, spread over the servers. */
const atOnce = <T>(times: number, run: (server: Server, index: number) => Promise<T>): Promise<T[]> =>
  Promise.all(Array.from({ length: times }, (_, index) => run(servers[index % servers.length], index)));

const person = { type: "CONTACT" as const, firstName: "Testy", lastName: "McSample" };

const there = (count: number, extra: Partial<Prisma.LeadCreateManyInput> = {}) =>
  prisma.lead.createMany({
    data: Array.from({ length: count }, () => ({
      ...person, dealerSlug: SLUG, idempotencyKey: randomUUID(), email: `${randomUUID()}@example.com`, nextAttemptAt: null, ...extra,
    })),
  });

/** Sends a form as a shopper does who is asked to send it again while we are busy. */
async function send(server: Server, extra: Partial<SentForm> = {}) {
  const form: SentForm = {
    dealer: server.dealer, sentAt: new Date(), formKey: randomUUID(), contentHash: "h", email: `${randomUUID()}@example.com`, suspicion: null, visitorKey: null, ...extra,
  };
  for (let tries = 0; tries < 50; tries++) {
    const { result } = await server.saveOnce(form, async () => person);
    if (result.ok) return result.lead.heldReason ?? "sent";
    if (!result.errors.form?.includes("couldn't confirm")) return "refused";
  }
  throw new Error("This database is too slow for the check. Run it from a machine close to the database.");
}

function tally(results: string[]) {
  const counts: Record<string, number> = {};
  for (const result of results) counts[result] = (counts[result] ?? 0) + 1;
  return counts;
}

const EMAIL = { email: "testy@example.com" };
const VISITOR = { visitorKey: "visitor" };
const SPAM = { heldReason: "TOO_FAST" as HoldReason };

test.each<[string, number, Partial<Prisma.LeadCreateManyInput>, Partial<SentForm>, Record<string, number>]>([
  ["the 6th of one email address is held", 3, EMAIL, EMAIL, { sent: 2, SAME_EMAIL: 10 }],
  ["the 21st of one email address is refused", 17, EMAIL, EMAIL, { SAME_EMAIL: 3, refused: 9 }],
  ["the 11th of one visitor is held", 8, VISITOR, VISITOR, { sent: 2, SAME_VISITOR: 10 }],
  ["the 31st of one visitor is refused", 27, VISITOR, VISITOR, { SAME_VISITOR: 3, refused: 9 }],
  ["the dealer's 41st real one is held", 38, {}, {}, { sent: 2, DEALER_HOUR: 10 }],
  ["the dealer's 501st is refused if it is suspicious", 497, SPAM, { suspicion: "TOO_FAST" }, { TOO_FAST: 3, refused: 9 }],
])("lead limits: of 12 sent at once, %s", async (_, count, rows, form, expected) => {
  await there(count, rows);
  expect(tally(await atOnce(12, (server) => send(server, form)))).toEqual(expected);
});

test("the same form sent 12 times at once is one lead", async () => {
  const form = { sentAt: new Date(), formKey: randomUUID(), ...EMAIL };
  expect(tally(await atOnce(12, (server) => send(server, form)))).toEqual({ sent: 12 });
  expect(await prisma.lead.count()).toBe(1);
});

/** Asks again while too many others hold the lock, which counts nothing. */
async function attempt(server: Server, source: Parameters<Server["startAttempt"]>[0]) {
  for (let tries = 0; tries < 50; tries++) {
    const answer = await server.startAttempt(source).catch(() => null);
    if (answer !== null) return answer;
  }
  throw new Error("This database is too slow for the check. Run it from a machine close to the database.");
}

test("login limits: of 30 guesses at once at one account from one address, 5 are checked", async () => {
  const source = { email: "pat@dealer.example", address: "203.0.113.10" };
  const results = await atOnce(30, (server) => attempt(server, source));
  expect(results.filter(Boolean)).toHaveLength(5);
});

test("login limits: of 40 guesses at once at many accounts from one address, 20 are checked", async () => {
  const results = await atOnce(40, (server, index) => attempt(server, { email: `user${index}@dealer.example`, address: "203.0.113.10" }));
  expect(results.filter(Boolean)).toHaveLength(20);
});

test("of 20 runs started at once for one lead, one sends its three emails", async () => {
  const { id } = await prisma.lead.create({ data: { ...person, ...EMAIL, dealerSlug: SLUG, idempotencyKey: randomUUID() } });
  await atOnce(20, (server) => server.processLead(id));
  expect(provider.requests.map(stepOf)).toEqual(["reply", "adf", "alert"]);
  expect((await prisma.lead.findUniqueOrThrow({ where: { id } })).attempts).toBe(1);
});

test("of 12 jobs started at once, one writes to the dealer about held leads", async () => {
  await there(3, SPAM);
  const sent = await atOnce(12, async (server) => (await server.queueHeldNotices(), await server.sendDueNotices()));
  expect(sent.filter((count) => count > 0)).toEqual([1]);
  expect(provider.requests.map(stepOf)).toEqual(["notice"]);
  expect(await prisma.notice.findMany()).toMatchObject([{ dealerSlug: SLUG, attempts: 1 }]);
  expect(await prisma.lead.count({ where: { heldNoticeId: null } })).toBe(0);
});

test("of 12 jobs started at once, one tells the owner about a trouble", async () => {
  await there(1, { adfProblem: "BOUNCED", adfFailedAt: new Date() });
  const sent = await atOnce(12, async (server) => (await server.checkForTrouble(), await server.sendDueNotices()));
  expect(sent.filter((count) => count > 0)).toEqual([1]);
  expect(provider.requests.map(stepOf)).toEqual(["notice"]);
  expect(await prisma.trouble.count({ where: { OR: [{ toldOn: false }, { noticeId: { not: null } }] } })).toBe(0);
});

test("two owners who pause a website at the same moment make one change, and one line about it", async () => {
  await prisma.user.create({ data: { ...OWNER, passwordHash: "none" } });
  expect(await atOnce(2, (server) => server.setWebsiteState(SLUG, "PAUSED"))).toEqual([{}, {}]);
  const { since } = await prisma.dealerAccount.findUniqueOrThrow({ where: { dealerSlug: SLUG } });
  expect(await prisma.ownerAction.findMany()).toMatchObject([{ kind: "SET_WEBSITE_STATE", byUserId: OWNER.id, websiteState: "PAUSED", at: since }]);
});

// Not on a server that runs one transaction at a time: there everything would wait for the one that holds the locks.
test.skipIf(!inject("runsTogether"))("nobody waits without limit for a lock that another server holds", async () => {
  await there(1, SPAM);
  const holder = new pg.Client({ connectionString: url });
  await holder.connect();
  await holder.query("BEGIN");
  // Every lock there is.
  await holder.query("SELECT pg_advisory_xact_lock(hashtext(name)) FROM unnest($1::text[]) AS name", [
    [`submit-lead:${SLUG}`, `held-notice:${SLUG}`, `import-inventory:${SLUG}`, `website-state:${SLUG}`, "owner-alert"],
  ]);
  await holder.query('LOCK TABLE "LoginAttempt"');
  const [server] = servers;
  const start = performance.now();
  const took = async (work: Promise<unknown>) => (await work.catch(() => {}), performance.now() - start);
  const form: SentForm = { dealer: server.dealer, sentAt: new Date(), formKey: randomUUID(), contentHash: "h", ...EMAIL, suspicion: null, visitorKey: null };
  const [lead, login, notice, check, importing, state] = await Promise.all([
    took(server.saveOnce(form, async () => person)),
    took(server.startAttempt({ email: "pat@dealer.example", address: "203.0.113.10" })),
    took(server.queueHeldNotices()),
    took(server.checkForTrouble()),
    took(server.importInventory(SLUG, [])),
    took(server.setWebsiteState(SLUG, "PAUSED")),
  ]);
  await holder.query("ROLLBACK");
  await holder.end();
  expect(lead).toBeLessThan(10_000);
  expect(login).toBeLessThan(10_000);
  expect(notice).toBeLessThan(10_000);
  expect(check).toBeLessThan(15_000);
  expect(importing).toBeLessThan(30_000);
  expect(state).toBeLessThan(10_000);
  expect(await prisma.lead.count()).toBe(1);
  expect(await prisma.notice.count()).toBe(0);
  expect(await prisma.dealerAccount.count()).toBe(0);
});

test("8 imports of one dealer at once all succeed, and each car is there once", async () => {
  const cars = Array.from({ length: 30 }, (_, index): VehicleInput => ({
    vin: `TESTVIN${String(index).padStart(10, "0")}`, stockNumber: `STOCK-${index}`, year: 2020, make: "Honda", model: "Civic", trim: null,
    price: 18995, mileage: 42100, bodyType: "CAR", drivetrain: null, transmission: null, fuel: null, exteriorColor: null, description: null, photos: [],
  }));
  // Half of the feeds list the cars in the opposite order.
  const results = await atOnce(8, (server, index) => server.importInventory(SLUG, index % 2 ? cars : [...cars].reverse()));
  expect(results.map(({ ok, added, updated, sold }) => ({ ok, added, updated, sold })).sort((a, b) => b.added - a.added)).toEqual([
    { ok: true, added: 30, updated: 0, sold: 0 },
    ...Array.from({ length: 7 }, () => ({ ok: true, added: 0, updated: 0, sold: 0 })),
  ]);
  expect(await prisma.vehicle.count({ where: { dealerSlug: SLUG, status: "LISTED" } })).toBe(30);
  expect(await prisma.importRun.count({ where: { ok: true } })).toBe(8);
});
