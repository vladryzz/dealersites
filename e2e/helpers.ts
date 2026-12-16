import { readFileSync } from "node:fs";
import { readdir, readFile, rm } from "node:fs/promises";
import path from "node:path";
import { expect, type Page } from "@playwright/test";
import { prisma } from "@/db/client";
import { aamotorpdx } from "@/dealers/aamotorpdx";
import { parseFeed } from "@/inventory/feed";
import { importInventory } from "@/inventory/import";
import { formToken } from "@/leads/bot-check";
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

/** An email the app wrote for a lead, once it is there: "reply", "adf" or "alert". */
export async function readEmail(leadId: string, step: string): Promise<string> {
  const file = path.join(MAILBOX, `lead-${leadId}-${step}.txt`);
  await expect.poll(() => readFile(file, "utf8").catch(() => ""), { message: `${step} email` }).not.toBe("");
  return readFile(file, "utf8");
}

/** Whether the app wrote any email for a lead. */
export const hasEmails = async (leadId: string) =>
  (await readdir(MAILBOX).catch(() => [])).some((name) => name.startsWith(`lead-${leadId}-`));

/** The email about held leads, once the retry job has written it. */
export async function readHeldNotice(): Promise<string> {
  const { id } = await prisma.heldNotice.findFirstOrThrow();
  return readFile(path.join(MAILBOX, `held-${id}-notice.txt`), "utf8");
}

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
  const answer = page.waitForResponse((response) => response.request().method() === "POST");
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
