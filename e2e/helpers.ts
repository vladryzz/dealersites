import { readFileSync } from "node:fs";
import { readFile, rm } from "node:fs/promises";
import path from "node:path";
import { expect, type Page } from "@playwright/test";
import { aamotorpdx } from "@/dealers/aamotorpdx";
import { parseFeed } from "@/inventory/feed";
import { importInventory } from "@/inventory/import";
import { resetDb } from "../tests/helpers/db";

const sample = readFileSync(path.join(import.meta.dirname, "../tests/fixtures/dealercenter-sample.csv"), "utf8");

/** Empties the test database, then lists the twelve sample cars. */
export async function seedInventory() {
  await resetDb();
  const { rows } = parseFeed(sample, aamotorpdx.dealercenter.fieldMap);
  expect((await importInventory(aamotorpdx.slug, rows)).ok).toBe(true);
}

export const byVin = (n: string) => ({ dealerSlug_vin: { dealerSlug: aamotorpdx.slug, vin: `TSTSAMPLE000000${n}` } });

const MAILBOX = path.join(import.meta.dirname, "../.emails-e2e");

export const emptyMailbox = () => rm(MAILBOX, { recursive: true, force: true });

/** An email the app wrote for a lead, once it is there: "reply", "adf" or "alert". */
export async function readEmail(leadId: string, step: string): Promise<string> {
  const file = path.join(MAILBOX, `lead-${leadId}-${step}.txt`);
  await expect.poll(() => readFile(file, "utf8").catch(() => ""), { message: `${step} email` }).not.toBe("");
  return readFile(file, "utf8");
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
