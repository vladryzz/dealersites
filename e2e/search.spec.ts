import { expect, test, type Page } from "@playwright/test";
import { prisma } from "@/db/client";
import { collectErrors, seedInventory } from "./helpers";

// What makes the site easy to find: pages for types and nearby cities, and what speaks for the dealer.

/** The same build with sample numbers and reviews. */
const WITH_SAMPLES = "http://aamotorpdx.localhost:3101/";

const proof = (page: Page) => page.getByRole("region", { name: "Our record so far" });
const labels = async (page: Page) =>
  (await page.locator('script[type="application/ld+json"]').allTextContents()).map((text) => JSON.parse(text));

test.beforeEach(seedInventory);
test.afterAll(() => prisma.$disconnect());

test("a type has a page with only its cars, and the home page links to it", async ({ page }) => {
  const errors = collectErrors(page);
  await page.goto("/");
  await page.getByRole("link", { name: "Used SUVs in Portland" }).click();
  await expect(page).toHaveURL("/used-cars/suvs");
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Used SUVs in Portland, OR");
  await expect(page).toHaveTitle("Used SUVs in Portland, OR | A&A MOTOR PDX");
  await expect(page.locator('link[rel="canonical"]')).toHaveAttribute("href", "https://www.aamotorpdx.com/used-cars/suvs");
  await expect(page.locator("main article")).toHaveCount(3);
  expect((await labels(page)).find((d) => d["@type"] === "ItemList").itemListElement).toHaveLength(3);
  expect(errors).toEqual([]);
});

test("a type that has sold out stays open, but out of search results, links and the sitemap", async ({ page, request }) => {
  await prisma.vehicle.updateMany({ where: { bodyType: "VAN" }, data: { status: "SOLD", soldAt: new Date() } });
  expect((await page.goto("/used-cars/vans"))?.status()).toBe(200);
  await expect(page.locator('meta[name="robots"]')).toHaveAttribute("content", /noindex/);
  await expect(page.getByText("None are listed right now")).toBeVisible();
  await page.goto("/");
  await expect(page.getByRole("link", { name: "Used vans in Portland" })).toHaveCount(0);
  expect(await (await request.get("/sitemap.xml")).text()).not.toContain("/used-cars/vans");
});

test("shoppers from Vancouver get the way here and cars", async ({ page }) => {
  await page.goto("/used-cars/vancouver-wa");
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Used cars near Vancouver, WA");
  await expect(page.getByRole("link", { name: "Directions from Vancouver" })).toHaveAttribute("href", /origin=Vancouver%2C\+WA&destination=5713/);
  await expect(page.locator("main article")).toHaveCount(6);
  await expect(page.getByRole("link", { name: "See all 12 vehicles" })).toBeVisible();
});

test("any other address there is not found", async ({ page }) => {
  expect((await page.goto("/used-cars/boats"))?.status()).toBe(404);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("We can't find that page");
  await expect(page).toHaveTitle("Page not found | A&A MOTOR PDX");
});

test("the home page answers questions, and shows no numbers or reviews that the dealer hasn't given", async ({ page }) => {
  await page.goto("/");
  await expect(page).toHaveTitle("Used cars in Portland, OR, serving Vancouver, WA | A&A MOTOR PDX");
  await expect(page.getByText("How do I choose the best used car dealership in Portland?")).toBeVisible();
  await expect(page.getByText(/Years in business|Cars sold|What customers say|Sample/)).toHaveCount(0);
});

test("the numbers count up once they are in sight, and the reviews step in", async ({ page }) => {
  await page.goto(WITH_SAMPLES);
  const sold = proof(page).locator("dd").last();
  const moving = sold.locator("[aria-hidden]").first();
  await expect(moving).toHaveText("0+");
  await sold.scrollIntoViewIfNeeded();
  await expect(moving).toHaveText("1,850+");
  await page.getByRole("link", { name: "Read all reviews on Google" }).scrollIntoViewIfNeeded();
  await page.mouse.wheel(0, 600);
  await expect(page.locator(".step-list")).toHaveAttribute("data-seen", "true");
  await expect(proof(page).getByRole("listitem")).toHaveCount(3);
  await expect(proof(page).getByText(/Sample numbers and reviews/)).toBeVisible();
});

test("reviews much longer than a phone's window still appear", async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 500 });
  await page.goto(WITH_SAMPLES);
  await page.addStyleTag({ content: ".step-list > li { min-height: 1500px }" });
  const list = page.locator(".step-list");
  await expect(list).toHaveAttribute("data-seen", "false");
  await list.evaluate((ul) => window.scrollTo(0, ul.getBoundingClientRect().top + window.scrollY - 200));
  await expect(list).toHaveAttribute("data-seen", "true");
});

for (const [name, use] of [["without JavaScript", { javaScriptEnabled: false }], ["with reduced motion", { contextOptions: { reducedMotion: "reduce" } }]] as const) {
  test.describe(name, () => {
    test.use(use);
    test("numbers and reviews are simply there", async ({ page }) => {
      await page.goto(WITH_SAMPLES);
      await expect(proof(page).locator("dd")).toHaveText(["12", "1,850+"]);
      for (const review of await proof(page).getByRole("listitem").all()) await expect(review).toHaveCSS("opacity", "1");
      await expect(page.locator("[data-seen]")).toHaveCount(0);
    });
  });
}

for (const url of [WITH_SAMPLES, "/used-cars/trucks", "/used-cars/vancouver-wa"]) {
  test(`no sideways scrolling on a phone: ${url}`, async ({ page }) => {
    for (const width of [375, 320]) {
      await page.setViewportSize({ width, height: 812 });
      await page.goto(url);
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width);
    }
  });
}
