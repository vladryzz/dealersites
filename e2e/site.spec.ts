import { readFileSync } from "node:fs";
import path from "node:path";
import { expect, test, type Page } from "@playwright/test";
import { prisma } from "@/db/client";
import { aamotorpdx } from "@/dealers/aamotorpdx";
import { parseFeed } from "@/inventory/feed";
import { importInventory } from "@/inventory/import";
import { resetDb } from "../tests/helpers/db";

const DEALER = aamotorpdx.slug;
const sample = readFileSync(path.join(import.meta.dirname, "../tests/fixtures/dealercenter-sample.csv"), "utf8");
const DAY = 24 * 60 * 60 * 1000;

const byVin = (n: string) => ({ dealerSlug_vin: { dealerSlug: DEALER, vin: `TSTSAMPLE000000${n}` } });

/** The sample's photo host does not exist. Answer for it: a drawn image, or a failure. */
async function servePhotos(page: Page, works: (url: string) => boolean) {
  await page.route("https://photos.example.com/**", (route) =>
    works(route.request().url())
      ? route.fulfill({
          contentType: "image/svg+xml",
          body: '<svg xmlns="http://www.w3.org/2000/svg" width="800" height="600"><rect width="800" height="600" fill="#b9b2a5"/></svg>',
        })
      : route.abort(),
  );
}

/** Console errors and uncaught exceptions, without the photo requests a test fails on purpose. */
function collectErrors(page: Page): string[] {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  page.on("console", (m) => {
    if (m.type() === "error" && !m.location().url.startsWith("https://photos.example.com/")) errors.push(m.text());
  });
  return errors;
}

const cards = (page: Page) => page.locator("#cars article");

test.beforeEach(async () => {
  await resetDb();
  const { rows } = parseFeed(sample, aamotorpdx.dealercenter.fieldMap);
  expect((await importInventory(DEALER, rows)).ok).toBe(true);
});

test.afterAll(() => prisma.$disconnect());

test("home shows listed cars and vehicle page loads", async ({ page }) => {
  await servePhotos(page, () => true);
  const errors = collectErrors(page);
  await page.goto("/");
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Used cars in Portland, OR");
  await expect(cards(page)).toHaveCount(12);

  const first = cards(page).filter({ hasText: "$" }).first();
  const name = await first.getByRole("heading").innerText();
  const price = await first.getByText(/^\$[\d,]+$/).innerText();
  await first.getByRole("link", { name }).click();

  await expect(page).toHaveURL(/\/cars\/\d{4}-[a-z0-9-]+-\d{6}$/);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(name);
  await expect(page.getByText(price, { exact: true })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Check availability" })).toBeVisible();
  await expect(page.locator('meta[name="robots"]')).toHaveCount(0);
  expect(errors).toEqual([]);
});

const CONTENT_PAGES = ["/visit", "/about", "/faq", "/contact"];
const DIRECTIONS = "https://maps.google.com/?q=5713%20SE%2082nd%20Ave%2C%20Portland%2C%20OR%2097266";
const TEL = "tel:+15033862867";

test("content pages render dealer facts", async ({ page }) => {
  const errors = collectErrors(page);
  const main = page.locator("main");

  await page.goto("/visit");
  await expect(main.getByText("5713 SE 82nd Ave")).toBeVisible();
  await expect(main.getByText("Portland, OR 97266")).toBeVisible();
  await expect(main.locator("dl > div").filter({ hasText: "Saturday" })).toContainText("10 AM to 3 PM");
  await expect(main.getByRole("link", { name: "Get directions" })).toHaveAttribute("href", DIRECTIONS);
  await expect(main.locator(`a[href="${TEL}"]`)).toBeVisible();

  await main.getByRole("link", { name: "Contact us" }).click();
  await expect(page).toHaveURL("/contact");
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Contact us");
  await expect(main.locator(`a[href="${TEL}"]`)).toBeVisible();
  await expect(main.getByRole("link", { name: "Get directions" })).toHaveAttribute("href", DIRECTIONS);
  await expect(main.locator("dl > div").filter({ hasText: "Saturday" })).toContainText("10 AM to 3 PM");

  await page.goto("/about");
  await expect(main.getByText(aamotorpdx.about)).toBeVisible();

  await page.goto("/faq");
  const jsonLd = await page.locator('script[type="application/ld+json"]').allTextContents();
  const faq = jsonLd.map((t) => JSON.parse(t)).find((d) => d["@type"] === "FAQPage");
  expect(faq.mainEntity).toHaveLength(aamotorpdx.faq.length);
  expect(errors).toEqual([]);
});

test("content pages have their own title and description", async ({ page }) => {
  const seen = new Set<string | null>();
  for (const url of ["/", ...CONTENT_PAGES]) {
    await page.goto(url);
    await expect(page.locator('link[rel="canonical"]')).toHaveAttribute("href", `https://aamotorpdx.com${url === "/" ? "" : url}`);
    seen.add(await page.title());
    seen.add(await page.locator('meta[name="description"]').getAttribute("content"));
  }
  expect(seen.size).toBe(2 * (1 + CONTENT_PAGES.length));
});

test("the contact page is linked from the footer, not the main menu", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByRole("contentinfo").getByRole("link", { name: "Contact" })).toHaveAttribute("href", "/contact");
  await expect(page.getByRole("banner").getByRole("link", { name: "Contact" })).toHaveCount(0);
});

test("content pages exist only on a dealer's host", async ({ request }) => {
  for (const url of CONTENT_PAGES) {
    expect((await request.get(url)).status(), url).toBe(200);
    expect((await request.get(`http://unknown.localhost:3100${url}`)).status(), url).toBe(404);
  }
});

test.describe("without JavaScript", () => {
  test.use({ javaScriptEnabled: false });

  test("every FAQ entry is readable", async ({ page }) => {
    await page.goto("/faq");
    for (const { q, a } of aamotorpdx.faq) {
      await expect(page.locator("main").getByText(q, { exact: true })).toBeVisible();
      await expect(page.locator("main").getByText(a, { exact: true })).toBeVisible();
    }
  });

  test("tabs and sort live in the URL", async ({ page }) => {
    await page.goto("/");
    await page.getByRole("navigation", { name: "Vehicle type" }).getByRole("link", { name: /^SUVs/ }).click();
    await page.getByRole("navigation", { name: "Sort" }).getByRole("link", { name: /^Price/ }).click();
    await expect(page).toHaveURL("/?type=suv&sort=price#cars");
    await expect(cards(page).getByRole("heading")).toHaveText([
      "2018 Ford Explorer XLT",
      "2019 Jeep Wrangler Sport",
      "2023 Kia Sportage LX", // call for price, so last
    ]);
  });
});

test("invalid filter values show the default list", async ({ page }) => {
  await page.goto("/?type=boat&sort=cheapest");
  await expect(cards(page)).toHaveCount(12);
});

test("a car with no price asks the shopper to call", async ({ page }) => {
  await page.goto("/cars/2023-kia-sportage-000012");
  await expect(page.getByText(/Call for price/)).toBeVisible();
  await expect(page.locator('main a[href="tel:+15033862867"]').first()).toBeVisible();
  const jsonLd = await page.locator('script[type="application/ld+json"]').allTextContents();
  const car = jsonLd.map((t) => JSON.parse(t)).find((d) => d["@type"] === "Car");
  expect(car.vehicleIdentificationNumber).toBe("TSTSAMPLE00000012");
  expect(JSON.stringify(car)).not.toContain("price");
});

test("photos that fail to load leave a placeholder, not a broken image", async ({ page }) => {
  await servePhotos(page, () => false);
  await page.goto("/");
  await cards(page).first().scrollIntoViewIfNeeded();
  await expect(cards(page).first().getByText("Photo coming soon")).toBeVisible();
  await expect(cards(page).first().locator("img")).toHaveCount(0);
  await page.goto("/cars/2020-honda-civic-000001");
  await expect(page.getByText("Photo coming soon")).toBeVisible();
  await expect(page.locator("main img")).toHaveCount(0);
});

test("the gallery steps through its photos and drops one that fails", async ({ page }) => {
  await servePhotos(page, (url) => !url.endsWith("01-2.jpg"));
  await page.goto("/cars/2020-honda-civic-000001");
  await expect(page.getByAltText("2020 Honda Civic EX, photo 1 of 2")).toBeVisible();
  await page.getByRole("button", { name: "Next photo" }).click();
  await expect(page.getByAltText("2020 Honda Civic EX, photo 2 of 2")).toHaveAttribute("src", /01-3\.jpg$/);
});

for (const reducedMotion of ["no-preference", "reduce"] as const) {
  test(`changing photo slides it in unless motion is reduced: ${reducedMotion}`, async ({ page }) => {
    await page.emulateMedia({ reducedMotion });
    await servePhotos(page, () => true);
    await page.goto("/cars/2020-honda-civic-000001");
    await page.getByRole("button", { name: "Next photo" }).click();
    const photo = page.getByAltText("2020 Honda Civic EX, photo 2 of 3");
    await expect(photo).toBeVisible();
    const animation = await photo.evaluate((img) => getComputedStyle(img.parentElement!).animationName);
    expect(animation).toBe(reducedMotion === "reduce" ? "none" : "photo-in");
  });
}

test("the phone menu closes on Escape and returns focus to its button", async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 812 });
  await page.goto("/");
  const button = page.locator("summary");
  const link = page.getByRole("banner").getByRole("link", { name: "Financing" });
  await button.click();
  await expect(link).toBeVisible();
  await link.focus();
  await page.keyboard.press("Escape");
  await expect(link).toBeHidden();
  await expect(button).toBeFocused();
});

test("the theme follows the visitor's system setting", async ({ page }) => {
  const ground = () => page.evaluate(() => getComputedStyle(document.body).backgroundColor);
  await page.emulateMedia({ colorScheme: "light" });
  await page.goto("/");
  expect(await ground()).toBe("rgb(247, 245, 240)");
  await page.emulateMedia({ colorScheme: "dark" });
  expect(await ground()).toBe("rgb(20, 19, 17)");
});

test("sold cars appear only in the Sold tab, for 14 days", async ({ page }) => {
  await prisma.vehicle.update({ where: byVin("01"), data: { status: "SOLD", soldAt: new Date(Date.now() - 2 * DAY) } });
  await prisma.vehicle.update({ where: byVin("02"), data: { status: "SOLD", soldAt: new Date(Date.now() - 15 * DAY) } });

  await page.goto("/");
  await expect(cards(page)).toHaveCount(10);
  await expect(page.locator("main").getByText("2020 Honda Civic EX")).toHaveCount(0);
  await page.goto("/?type=sold");
  await expect(cards(page).getByRole("heading")).toHaveText(["2020 Honda Civic EX"]);
  await expect(cards(page).getByText("Sold", { exact: true })).toBeVisible();

  expect((await page.goto("/cars/2020-honda-civic-000001"))?.status()).toBe(200);
  await expect(page.getByText("This vehicle has been sold")).toBeVisible();
  await expect(page.locator('meta[name="robots"]')).toHaveAttribute("content", /noindex/);
  expect((await page.goto("/cars/2019-toyota-tacoma-000002"))?.status()).toBe(404);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("This vehicle is no longer listed");
});

test("an old slug redirects to the current one", async ({ page }) => {
  await page.goto("/cars/2020-honda-accord-000001");
  await expect(page).toHaveURL("/cars/2020-honda-civic-000001");
});

test("feed text is shown as text and cannot run", async ({ page }) => {
  const description = '</script><script>window.hacked = true</script><img src=x onerror="window.hacked = true">';
  await prisma.vehicle.update({ where: byVin("01"), data: { description } });
  await page.goto("/cars/2020-honda-civic-000001");
  await expect(page.getByText(description)).toBeVisible();
  expect(await page.evaluate(() => "hacked" in window)).toBe(false);
});

test("empty tab and empty inventory say so", async ({ page }) => {
  await page.goto("/?type=sold");
  await expect(page.getByText("Nothing sold in the last two weeks")).toBeVisible();
  await resetDb();
  await page.goto("/");
  await expect(page.getByText("No vehicles are listed right now")).toBeVisible();
});

test("sitemap and robots use the dealer's domain and only its cars", async ({ request }) => {
  await prisma.vehicle.update({ where: byVin("01"), data: { dealerSlug: "other" } });
  await prisma.vehicle.update({ where: byVin("02"), data: { status: "SOLD", soldAt: new Date() } });
  const sitemap = await (await request.get("/sitemap.xml")).text();
  const urls = [...sitemap.matchAll(/<loc>(.*?)<\/loc>/g)].map((m) => m[1]);
  expect(urls).toHaveLength(15); // home, four content pages, ten listed cars
  for (const path of CONTENT_PAGES) expect(urls).toContain(`https://aamotorpdx.com${path}`);
  expect(urls.every((u) => u.startsWith("https://aamotorpdx.com/"))).toBe(true);
  expect(urls.join()).not.toMatch(/000001|000002/);
  expect(await (await request.get("/robots.txt")).text()).toContain("Sitemap: https://aamotorpdx.com/sitemap.xml");
});

for (const url of ["/", "/cars/2020-honda-civic-000001", "/?type=sold", ...CONTENT_PAGES]) {
  test(`no sideways scrolling on a phone: ${url}`, async ({ page }) => {
    await page.setViewportSize({ width: 375, height: 812 });
    await page.goto(url);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(375);
  });
}
