import { randomUUID } from "node:crypto";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { prisma } from "@/db/client";
import type { DealerConfig } from "@/dealers/schema";
import type { LeadType, Prisma } from "@/generated/prisma/client";
import { setEmailTransport } from "@/leads/email";
import { resetDb } from "./helpers/db";
import { FakeProvider } from "./helpers/email";

// Each lead causes one email, to DealerCenter, which answers the shopper and tells the dealer's people.

const LEAD_ADDRESS = "leads@dealercenter.example";
const OWNER = "owner@example.com";
const real = await vi.importActual<typeof import("@/dealers")>("@/dealers");
const dealer: DealerConfig = { ...real.getDealer("aamotorpdx"), dealercenter: { ...real.getDealer("aamotorpdx").dealercenter, leadEmail: LEAD_ADDRESS } };
vi.mock("@/dealers", async (original) => ({ ...(await original<typeof import("@/dealers")>()), getDealer: () => dealer, allDealers: () => [dealer] }));
const { processLead } = await import("@/leads/process");
const { queueHeldNotices } = await import("@/leads/held-notice");
const { sendDueNotices } = await import("@/leads/notice");
const { stepStates } = await import("@/portal/status");

let provider: FakeProvider;
beforeEach(async () => {
  await resetDb();
  provider = new FakeProvider();
  setEmailTransport(provider.send);
  vi.stubEnv("PLATFORM_SENDING_DOMAIN", "platform.example");
  vi.stubEnv("OWNER_ALERT_EMAIL", OWNER);
});
afterEach(() => {
  setEmailTransport(null);
  vi.unstubAllEnvs();
});

const makeLead = (type: LeadType, extra: Partial<Prisma.LeadUncheckedCreateInput> = {}) =>
  prisma.lead.create({
    data: { dealerSlug: dealer.slug, type, idempotencyKey: randomUUID(), firstName: "Marisol", lastName: "Trentham", email: "marisol@example.com", ...extra },
  });

test.each<LeadType>(["VEHICLE", "TRADE", "CONTACT", "FINANCE"])("a %s lead sends one email, to DealerCenter", async (type) => {
  const { id } = await makeLead(type);
  await processLead(id);
  expect(provider.delivered.map(({ to }) => to)).toEqual([[LEAD_ADDRESS]]);
  expect(await prisma.lead.findUniqueOrThrow({ where: { id } })).toMatchObject({ adfStatus: "SENT", nextAttemptAt: null, lastError: null });
});

test("a credit application links to the portal, and says only that it came in", async () => {
  const { id } = await makeLead("FINANCE", { message: "my income is 4000" });
  await processLead(id);
  const [{ text }] = provider.delivered;
  expect(text).toContain("Credit application received.");
  expect(text).toContain(`https://app.platform.example/portal/leads/${id}`);
  expect(text).not.toContain("4000");
});

test("a lead that isn't an application has no such link", async () => {
  const { id } = await makeLead("CONTACT");
  await processLead(id);
  expect(provider.delivered[0].text).not.toContain("/portal/leads/");
});

test("held leads are told to the owner and not to the dealer", async () => {
  await makeLead("CONTACT", { heldReason: "HIDDEN_FIELD" });
  await queueHeldNotices();
  await sendDueNotices();
  expect(provider.delivered.map(({ to }) => to)).toEqual([[OWNER]]);
});

test("without the owner's address no notice is written, and the lead can still be told about later", async () => {
  vi.stubEnv("OWNER_ALERT_EMAIL", "");
  await makeLead("CONTACT", { heldReason: "HIDDEN_FIELD" });
  await queueHeldNotices();
  await sendDueNotices();
  expect(provider.delivered).toEqual([]);
  expect(await prisma.notice.count()).toBe(0);
  expect((await prisma.lead.findFirstOrThrow()).heldNoticeId).toBeNull();
});

test("the portal shows one step, also for a lead from before whose reply never went out", async () => {
  const lead = await makeLead("CONTACT", { replyStatus: "PENDING", adfStatus: "SENT", createdAt: new Date(Date.now() - 3_600_000) });
  expect(stepStates(lead)).toMatchObject([{ name: "Lead to DealerCenter", tone: "done" }]);
});
