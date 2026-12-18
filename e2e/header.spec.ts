import { expect, test, type Page } from "@playwright/test";
import { prisma } from "@/db/client";
import { collectErrors, seedInventory } from "./helpers";

// The menu bar: its dropdowns, its search, and the motion of the home page below it. Its look is in look.spec.ts.

const menu = (page: Page) => page.getByRole("banner").getByRole("navigation", { name: "Main" });
const types = (page: Page) => menu(page).getByRole("button", { name: "Types of cars" });
const trucks = (page: Page) => menu(page).getByRole("link", { name: "Trucks" });

test.beforeEach(async ({ page }) => {
  await seedInventory();
  await page.setViewportSize({ width: 1280, height: 800 });
});
test.afterAll(() => prisma.$disconnect());

test("the mouse opens the types in stock, and one of them leads to its page", async ({ page }) => {
  await prisma.vehicle.updateMany({ where: { bodyType: "VAN" }, data: { status: "SOLD", soldAt: new Date() } });
  const errors = collectErrors(page);
  await page.goto("/");
  await menu(page).getByRole("link", { name: "Cars", exact: true }).hover();
  await expect(trucks(page)).toBeVisible();
  await expect(menu(page).getByRole("link", { name: "Vans" })).toHaveCount(0);
  // Over to the next link, and the other dropdown takes its place.
  await menu(page).getByRole("link", { name: "Visit" }).hover();
  await expect(menu(page).getByText("Monday to Friday")).toBeVisible();
  await expect(trucks(page)).toBeHidden();
  await page.mouse.move(640, 700);
  await expect(menu(page).getByText("Monday to Friday")).toBeHidden();

  await menu(page).getByRole("link", { name: "Cars", exact: true }).hover();
  await trucks(page).click();
  await expect(page).toHaveURL("/used-cars/trucks");
  await page.mouse.move(640, 700);
  await expect(trucks(page)).toBeHidden();
  await expect(menu(page).locator("[aria-current]")).toHaveText("Cars");
  expect(errors).toEqual([]);
});

test("the keyboard opens and closes a dropdown", async ({ page }) => {
  await page.goto("/about");
  await expect(types(page)).toHaveAttribute("aria-expanded", "false");
  await types(page).focus();
  await page.keyboard.press("Enter");
  await expect(types(page)).toHaveAttribute("aria-expanded", "true");
  await page.keyboard.press("Tab");
  await expect(menu(page).getByRole("link", { name: "All vehicles" })).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(types(page)).toBeFocused();
  await expect(trucks(page)).toBeHidden();

  await page.keyboard.press("Enter");
  await expect(trucks(page)).toBeVisible();
  await menu(page).getByRole("link", { name: "Financing" }).focus();
  await expect(trucks(page)).toBeHidden();
});

test("a finger on a wide screen opens and closes a dropdown with its arrow", async ({ browser }) => {
  const context = await browser.newContext({ hasTouch: true, viewport: { width: 1180, height: 820 } });
  const page = await context.newPage();
  await page.goto("/about");
  await types(page).tap();
  await expect(trucks(page)).toBeVisible();
  await types(page).tap();
  await expect(trucks(page)).toBeHidden();
  await types(page).tap();
  await page.touchscreen.tap(600, 750);
  await expect(trucks(page)).toBeHidden();
  await context.close();
});

test("the search in the bar works from any page", async ({ page }) => {
  await page.goto("/visit");
  await page.getByRole("button", { name: "Find a car" }).click();
  const field = page.getByRole("banner").getByRole("searchbox");
  await expect(field).toBeFocused();
  // A mouse that passes by takes nothing away.
  await field.fill("honda");
  await menu(page).getByRole("link", { name: "Cars", exact: true }).hover();
  await expect(field).toBeVisible();
  await field.press("Enter");
  await expect(page).toHaveURL("/?q=honda#cars");
  await expect(page.locator("#cars article")).toHaveCount(2);
});

test("the search asks before it throws a part-filled application away", async ({ page }) => {
  const asked: string[] = [];
  let answer = false;
  page.on("dialog", async (dialog) => {
    asked.push(dialog.type());
    await (answer ? dialog.accept() : dialog.dismiss());
  });
  await page.goto("/finance");
  await page.getByLabel("First name").pressSequentially("Testy");
  await page.getByRole("button", { name: "Find a car" }).click();
  const field = page.getByRole("banner").getByRole("searchbox");
  await field.fill("honda");
  await field.press("Enter");
  await expect.poll(() => asked).toEqual(["confirm"]);
  await expect(page).toHaveURL("/finance");
  await expect(page.getByLabel("First name")).toHaveValue("Testy");
  answer = true;
  await field.press("Enter");
  await expect(page).toHaveURL("/?q=honda#cars");
  expect(asked).toEqual(["confirm", "confirm"]);
});

test("without any cars the menu has no types", async ({ page }) => {
  await prisma.vehicle.deleteMany();
  await page.goto("/about");
  await expect(menu(page).getByRole("button", { name: "Hours and more" })).toBeVisible();
  await expect(types(page)).toHaveCount(0);
});

for (const width of [320, 640, 1024, 1280, 1920]) {
  test(`nothing in the bar sticks out at ${width} px, even with a long name`, async ({ page }) => {
    await page.setViewportSize({ width, height: 800 });
    await page.goto("/about");
    const name = page.getByRole("banner").getByRole("link").first();
    for (const text of [null, "Northwest Columbia Family Motors of Vancouver"]) {
      if (text) await name.evaluate((e, value) => void (e.textContent = value), text);
      const bar = (await page.locator(".glass-bar").boundingBox())!;
      for (const part of await page.locator(".glass-bar a:visible, .glass-bar button:visible, .glass-bar summary:visible").all()) {
        const box = (await part.boundingBox())!;
        expect(box.x).toBeGreaterThanOrEqual(bar.x);
        expect(box.x + box.width).toBeLessThanOrEqual(bar.x + bar.width);
      }
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
    }
  });
}

test("cars rise once they are scrolled to, and not at all with reduced motion", async ({ page }) => {
  await page.goto("/");
  const last = page.locator(".car-grid > li").last();
  await expect(last).toHaveAttribute("data-seen", "false");
  await last.evaluate((e) => e.scrollIntoView({ block: "center" }));
  await expect(last).toHaveAttribute("data-seen", "true");
  await expect(last).toHaveCSS("opacity", "1");

  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto("/");
  await expect(page.getByRole("banner")).toHaveAttribute("data-live");
  await expect(page.locator(".rise[data-seen]")).toHaveCount(0);
  await expect(last).toHaveCSS("opacity", "1");
  await expect(page.getByRole("heading", { level: 1 })).toHaveCSS("animation-name", "none");
});

test.describe("without JavaScript", () => {
  test.use({ javaScriptEnabled: false });

  test("the links work, and no button is there that does nothing", async ({ page }) => {
    await page.goto("/");
    await expect(page.getByRole("banner").getByRole("button")).toHaveCount(0);
    await expect(page.locator(".car-grid > li").last()).toHaveCSS("opacity", "1");
    await menu(page).getByRole("link", { name: "Visit" }).click();
    await expect(page).toHaveURL("/visit");
  });
});
