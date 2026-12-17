import { expect, type Page } from "@playwright/test";
import { typeLikePeople } from "./helpers";

// Fills the application for financing the way a shopper does.

export const main = (page: Page) => page.locator("main");
export const field = (page: Page, label: string | RegExp) => main(page).getByLabel(label);
export const press = (page: Page, name: string) => main(page).getByRole("button", { name, exact: true }).click();
export const heading = (page: Page, name: string) => main(page).getByRole("heading", { level: 2, name, exact: true });
export const choose = (page: Page, group: string, option: string) =>
  main(page).getByRole("radiogroup", { name: group }).getByText(option, { exact: true }).click();

export async function fillYou(page: Page) {
  await field(page, "First name").fill("Testy");
  await field(page, "Last name").fill("McSample");
  await field(page, /^Phone/).fill("503-555-0100");
  await field(page, "Email").fill("testy@example.com");
  await field(page, /^Date of birth/).fill("07231984");
  await press(page, "Continue");
}
export async function fillHome(page: Page) {
  await field(page, "Street address").fill("742 Zephyrquarry Ln");
  await field(page, "City").fill("Imaginaryville");
  await field(page, "State").selectOption("OR");
  await field(page, "ZIP code").fill("97299");
  await choose(page, "Do you rent or own?", "Rent");
  await choose(page, "Time at this address", "2 to 5 years");
  await press(page, "Continue");
}
export async function fillWork(page: Page) {
  await choose(page, "Work status", "Employed");
  await choose(page, "Time at this job", "Over 5 years");
  await field(page, /^Employer/).fill("Fakecorp Widgets");
  await field(page, /^Monthly income/).fill("43217");
  await press(page, "Continue");
}
export async function fillCredit(page: Page) {
  await field(page, /^Down payment/).fill("$12,389");
  await main(page).getByRole("textbox", { name: "Social Security number" }).fill("219099999");
  await press(page, "Continue");
}
/** From the first step to the review, without anything for the ID step. */
export async function fillAll(page: Page, open = () => page.goto("/finance") as Promise<unknown>) {
  await open();
  await fillYou(page);
  await fillHome(page);
  await press(page, "Skip this step");
  await fillWork(page);
  await fillCredit(page);
  await expect(heading(page, "Review and send")).toBeFocused();
}
export const agree = async (page: Page) => {
  await main(page).locator("#authorization").check();
  await typeLikePeople(page);
};
