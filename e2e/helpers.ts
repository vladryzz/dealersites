import { readFileSync } from "node:fs";
import { readdir, readFile, rm } from "node:fs/promises";
import path from "node:path";
import { expect, type Page } from "@playwright/test";
import { prisma } from "@/db/client";
import { aamotorpdx } from "@/dealers/aamotorpdx";
import { parseFeed } from "@/inventory/feed";
import { importInventory } from "@/inventory/import";
import { formToken } from "@/leads/bot-check";
import { ownerAddressMark } from "@/watch/owner-address";
import { resetDb } from "../tests/helpers/db";

const sample = readFileSync(path.join(import.meta.dirname, "../tests/fixtures/dealercenter-sample.csv"), "utf8");

/** Empties the test database, then lists the twelve sample cars. */
export async function seedInventory() {
  await resetDb();
  const { rows } = parseFeed(sample, aamotorpdx.dealercenter.fieldMap);
  expect((await importInventory(aamotorpdx.slug, rows)).ok).toBe(true);
}

export const byVin = (n: string) => ({ dealerSlug_vin: { dealerSlug: aamotorpdx.slug, vin: `TSTSAMPLE000000${n}` } });

/** A form that is sent under 2 seconds after it was opened is held. Nobody types that fast but a test. */
export const typeLikePeople = (page: Page) => page.waitForTimeout(2_100);

const MAILBOX = path.join(import.meta.dirname, "../.emails-e2e");

export const emptyMailbox = () => rm(MAILBOX, { recursive: true, force: true });

/** The email to DealerCenter that the app wrote for a lead, once it is there. */
export async function readEmail(leadId: string, step = "adf"): Promise<string> {
  const file = path.join(MAILBOX, `lead-${leadId}-${step}.txt`);
  await expect.poll(() => readFile(file, "utf8").catch(() => ""), { message: `${step} email` }).not.toBe("");
  return readFile(file, "utf8");
}

/** The files of all emails the app wrote for a lead. */
export const emailsOf = async (leadId: string) =>
  (await readdir(MAILBOX).catch(() => [])).filter((name) => name.startsWith(`lead-${leadId}-`));
/** Whether the app wrote any email for a lead. */
export const hasEmails = async (leadId: string) => (await emailsOf(leadId)).length > 0;

/** The email about held leads. */
export async function readHeldNotice(): Promise<string> {
  return readNotice("HELD");
}

const NOTICE_FILES = { HELD: "held", OWNER: "owner" };

/**
 * The only notice of its kind since emptyMailbox(), once the app is done with it. The local server mixes up the
 * answers to queries that arrive together, unless they are in transactions, so this first waits for the file and
 * then asks in one.
 */
export async function readNotice(kind: keyof typeof NOTICE_FILES): Promise<string> {
  const find = async () => (await readdir(MAILBOX).catch(() => [])).filter((name) => new RegExp(`^${NOTICE_FILES[kind]}-\\w+-notice\\.txt$`).test(name));
  await expect.poll(find, { message: `${kind} notice` }).toHaveLength(1);
  await expect.poll(async () => (await prisma.$transaction([prisma.notice.count({ where: { kind, sentAt: { not: null } } })]))[0]).toBe(1);
  return readFile(path.join(MAILBOX, (await find())[0]), "utf8");
}

/** The owner had an email at this address before. Without one, the jobs first send "Alerts now go to this address". */
export const ownerHadAnEmail = () =>
  prisma.notice.create({ data: { kind: "OWNER", subject: "Earlier", text: "t", lastTriedAt: new Date(), sentTo: ownerAddressMark() } });

/** Has this page arrive as a copy from 25 hours ago, for example from the browser's own storage. */
export async function makeOld(page: Page, url: string) {
  const old = formToken(aamotorpdx.slug, Date.now() - 25 * 60 * 60 * 1000);
  await page.route(
    `**${url}`,
    async (route) => {
      const response = await route.fetch();
      const body = (await response.text()).replace(/[0-9a-z]{8}\.[\w-]{43}(?![\w-])/g, old);
      expect(body).toContain(old);
      await route.fulfill({ response, body });
    },
    { times: 1 },
  );
  return old;
}

/** Tells the page that it comes back from the browser's memory, and waits for what it asks the server. */
export async function comeBack(page: Page) {
  const answer = page.waitForResponse("**/api/form-token");
  await page.evaluate(() => void window.dispatchEvent(new PageTransitionEvent("pageshow", { persisted: true })));
  await answer;
}

/** Console errors and uncaught exceptions, without the sample's photos, whose host does not exist. */
export function collectErrors(page: Page): string[] {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  page.on("console", (m) => {
    if (m.type() === "error" && !m.location().url.startsWith("https://photos.example.com/")) errors.push(m.text());
  });
  return errors;
}
