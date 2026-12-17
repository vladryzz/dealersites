import { expect, type Page } from "@playwright/test";
import { hashPassword } from "@/auth/password";
import { prisma } from "@/db/client";
import { currentCode, giveApp } from "../tests/helpers/authenticator";

// Who can sign in to the portal in the specs, and how they do it.

export const APP = "http://app.localhost:3100";
const PASSWORD = "quiet-harbor-52";
export const DEALER = "pat@example.com";
export const OWNER = "sam@example.com";

export const button = (page: Page, name: string) => page.getByRole("button", { name, exact: true });

/** The dealer and the owner, each with an app for the second step. */
export async function makeLogins() {
  const passwordHash = await hashPassword(PASSWORD);
  await giveApp(await prisma.user.create({ data: { email: DEALER, passwordHash, role: "DEALER", dealerSlug: "aamotorpdx" } }));
  await giveApp(await prisma.user.create({ data: { email: OWNER, passwordHash, role: "OWNER" } }));
}

export async function fillLogin(page: Page, email = DEALER, password = PASSWORD) {
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Password").fill(password);
  await button(page, "Sign in").click();
}
/** The second step, with the app that beforeEach gave them. Each time with a code that counts as new. */
export async function fillCode(page: Page, email = DEALER) {
  await expect(page.getByRole("heading", { name: "Enter your code" })).toBeVisible();
  await giveApp(await prisma.user.findUniqueOrThrow({ where: { email } }));
  await page.getByLabel("Six-digit code").fill(currentCode());
  await button(page, "Sign in").click();
}
export async function signIn(page: Page, email = DEALER) {
  await page.goto(`${APP}/login`);
  await fillLogin(page, email);
  await fillCode(page, email);
  await expect(page).toHaveURL(email === OWNER ? `${APP}/admin` : `${APP}/portal`);
}
