import { expect, test, type Page } from "@playwright/test";
import { prisma } from "@/db/client";
import { aamotorpdx } from "@/dealers/aamotorpdx";
import { agree, fillAll, main, press } from "./application";
import { collectErrors, seedInventory, typeLikePeople } from "./helpers";

// The switch on a dealer's website. The server remembers the state for 15 seconds, so each change takes a while to
// show, and each test waits until the website is open again: no other test may meet a paused one.
test.describe.configure({ timeout: 120_000 });

const PHONE = "(503) 386-2867";
const CAR = "/cars/2020-honda-civic-000001";
const dealerSlug = aamotorpdx.slug;

/** Waits until the server goes by the new state. */
async function expectStatus(page: Page, status: number) {
  const ask = async () => (await page.request.get("/api/form-token")).status();
  await expect.poll(ask, { message: `answers ${status}`, timeout: 25_000, intervals: [1_000] }).toBe(status);
}
async function pause(page: Page) {
  await prisma.dealerAccount.upsert({ where: { dealerSlug }, create: { dealerSlug, websiteState: "PAUSED" }, update: { websiteState: "PAUSED" } });
  await expectStatus(page, 503);
}
async function open(page: Page) {
  await prisma.dealerAccount.deleteMany();
  await expectStatus(page, 200);
}

const plainPage = (page: Page) => page.getByRole("heading", { level: 1, name: "This website is currently unavailable." });

test.beforeEach(seedInventory);
test.afterEach(({ page }) => open(page));
test.afterAll(() => prisma.$disconnect());

test("a paused website shows one plain page, and the cars are there again afterwards", async ({ page }) => {
  await page.goto("/");
  await expect(page.locator("#cars article")).toHaveCount(12);
  await pause(page);

  // Who was on the website gets there with the next link, and everybody else at once.
  await page.getByRole("link", { name: "2020 Honda Civic EX" }).first().click();
  await expect(plainPage(page)).toBeVisible();
  await expect(page).toHaveURL(new RegExp(`${CAR}$`));

  const errors = collectErrors(page);
  for (const width of [320, 375, 1440]) {
    await page.setViewportSize({ width, height: 812 });
    for (const url of ["/", "/finance", "/finance/", CAR, "/nope"]) {
      const answer = (await page.goto(url))!;
      expect(answer.status(), url).toBe(503);
      expect(await answer.allHeaders(), url).toMatchObject({
        "content-type": "text/html; charset=utf-8", "retry-after": "86400", "cache-control": "no-store", "x-content-type-options": "nosniff", "x-frame-options": "DENY",
      });
      expect((await answer.headersArray()).filter(({ name }) => name.toLowerCase() === "content-security-policy"), url).toEqual([
        expect.objectContaining({ value: expect.stringContaining("default-src 'none'") }),
      ]);
      await expect(page).toHaveTitle("A&A MOTOR PDX");
      await expect(page.getByRole("banner")).toHaveText("A&A MOTOR PDX");
      await expect(plainPage(page)).toBeVisible();
      await expect(page.getByText("Please check back later.")).toBeVisible();
      await expect(page.locator("a, form, script, img")).toHaveCount(0);
      expect(await page.evaluate(() => document.documentElement.scrollWidth), url).toBe(width);
    }
    // Its styles are there, and it is light whatever the visitor's system says.
    await page.emulateMedia({ colorScheme: "dark" });
    expect(await page.evaluate(() => [getComputedStyle(document.body).backgroundColor, getComputedStyle(document.body).color])).toEqual(["rgb(255, 255, 255)", "rgb(10, 10, 10)"]);
  }
  // The browser itself says that each page came with a 503, and nothing else is wrong.
  expect(errors.filter((error) => !error.includes("503"))).toEqual([]);

  for (const path of ["/favicon.ico", "/robots.txt"]) expect((await page.request.get(path)).status(), path).toBe(200);
  for (const path of ["/share.png", "/sitemap.xml"]) expect((await page.request.get(path)).status(), path).toBe(503);
  expect((await page.request.get("http://app.localhost:3100/login")).status()).toBe(200);
  expect((await page.request.get("http://unknown.localhost:3100/")).status()).toBe(404);

  await open(page);
  await page.goto("/");
  await expect(page.locator("#cars article")).toHaveCount(12);
});

test("forms that were open when the pause began keep their entries, save nothing, and can be sent afterwards", async ({ page: message, context }) => {
  const application = await context.newPage();
  const field = (label: string) => main(message).getByRole("textbox", { name: label });
  await message.goto("/contact");
  await field("First name").fill("Testy");
  await field("Last name").fill("McSample");
  await field("Email").fill("testy@example.com");
  await field("Message").fill("Are you open on Sunday?");
  await typeLikePeople(message);
  await fillAll(application);
  await agree(application);
  await pause(message);

  const sendMessage = () => main(message).getByRole("button", { name: "Send message", exact: true }).click();
  await sendMessage();
  await press(application, "Send application");
  for (const page of [message, application]) {
    await expect(main(page).getByRole("alert")).toHaveText(`We could not confirm that this was sent. Please try again, or call us at ${PHONE}.`);
    await expect(main(page).getByRole("alert").locator("[data-form-error]")).toBeFocused();
  }
  await expect(message).toHaveURL("/contact");
  await expect(field("First name")).toHaveValue("Testy");
  await expect(field("Email")).toHaveValue("testy@example.com");
  await expect(field("Message")).toHaveValue("Are you open on Sunday?");
  await expect(application).toHaveURL("/finance");
  for (const text of ["Testy McSample", "742 Zephyrquarry Ln, Imaginaryville, OR 97299", "$43,217", "•••-••-9999"]) {
    await expect(main(application).getByText(text, { exact: true })).toBeVisible();
  }
  await expect(main(application).locator("#authorization")).toBeChecked();
  expect([await prisma.lead.count(), await prisma.creditApp.count()]).toEqual([0, 0]);

  await open(message);
  await sendMessage();
  await expect(main(message).getByText("Thanks, Testy. We're sending a reply to testy@example.com.")).toBeVisible();
  await press(application, "Send application");
  await expect(main(application).getByText("Thanks, Testy. We received your application")).toBeVisible();
  expect([await prisma.lead.count(), await prisma.creditApp.count()]).toEqual([2, 1]);
});
