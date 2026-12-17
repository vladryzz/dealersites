import { expect, test, type Page } from "@playwright/test";
import { prisma } from "@/db/client";
import { aamotorpdx } from "@/dealers/aamotorpdx";
import { makeApplication } from "../tests/helpers/leads";
import { agree, fillAll, main, press } from "./application";
import { collectErrors, seedInventory, typeLikePeople } from "./helpers";
import { APP, button, DEALER, fillLogin, makeLogins, OWNER, signIn } from "./login";

// The switch on a dealer's website. The server remembers the state for 15 seconds, so each change takes a while to
// show, and each test waits until the website is open again: no other test may meet a paused one.
test.describe.configure({ timeout: 120_000 });

const PHONE = "(503) 386-2867";
const SITE = "http://aamotorpdx.localhost:3100";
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

const DEALER_PAGE = `${APP}/admin/dealers/${dealerSlug}`;
const switchOf = (page: Page) => page.locator("section", { has: page.getByRole("heading", { name: "Website", exact: true }) });
const stateNow = (page: Page) => switchOf(page).getByRole("status");
const changes = async () => (await prisma.ownerAction.findMany({ orderBy: { at: "asc" } })).map(({ websiteState }) => websiteState);

test("the owner pauses a website and turns it back on", async ({ page }) => {
  await makeLogins();
  await signIn(page, OWNER);
  const errors = collectErrors(page);
  const row = page.getByRole("rowheader", { name: /A&A MOTOR PDX/ });
  const looks = [375, 1440].flatMap((width) => (["light", "dark"] as const).map((colorScheme) => ({ width, colorScheme })));
  for (const [i, { width, colorScheme }] of looks.entries()) {
    await page.setViewportSize({ width, height: 900 });
    await page.emulateMedia({ colorScheme });
    const expectFits = async () => expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width);
    await page.goto(DEALER_PAGE);
    await expect(stateNow(page)).toContainText("Active");
    // The same element says each state, or screen readers wouldn't hear of the change.
    await stateNow(page).evaluate((element) => Object.assign(element, { isSame: true }));
    const expectSaid = async (words: RegExp) => {
      await expect(stateNow(page)).toHaveText(words);
      expect(await stateNow(page).evaluate((element) => "isSame" in element)).toBe(true);
      await expect(page.getByRole("heading", { name: "Website", exact: true })).toBeFocused();
      await expectFits();
    };

    await button(page, "Pause website").click();
    await expect(page.getByRole("heading", { name: "Pause this website?" })).toBeFocused();
    await expect(page.getByText("A pause of more than a few days can cost the website its place in Google.")).toBeVisible();
    await expectFits();
    await button(page, "Keep it on").click();
    await expect(page.getByRole("heading", { name: "Pause this website?" })).toHaveCount(0);
    await expect(button(page, "Pause website")).toBeFocused();
    expect(await changes()).toHaveLength(i * 3);

    await button(page, "Pause website").click();
    await button(page, "Pause website").click();
    await expectSaid(/^Paused ?Since today, \d+:\d\d [AP]M ?This can take up to a minute\.$/);
    await expect(button(page, "Pause website")).toHaveCount(0);
    if (i === 0) await expectStatus(page, 503);
    await page.goto(`${APP}/admin`);
    await expect(row).toHaveText(/^A&A MOTOR PDX ?Paused$/);
    await expectFits();

    await page.goto(DEALER_PAGE);
    await stateNow(page).evaluate((element) => Object.assign(element, { isSame: true }));
    await button(page, "Turn back on").click();
    await expectSaid(/^Active ?Since today, .* ?This can take up to a minute\.$/);
    if (i === 0) await expectStatus(page, 200);
    await button(page, "Set to payment due").click();
    await expectSaid(/^Payment due/);
    await page.goto(`${APP}/admin`);
    await expect(row).toHaveText(/^A&A MOTOR PDX ?Payment due$/);
    await expectFits();
    await prisma.dealerAccount.deleteMany();
  }
  expect(await changes()).toEqual(looks.flatMap(() => ["PAUSED", "ACTIVE", "PAYMENT_DUE"]));
  expect(errors).toEqual([]);
});

test("when the session has ended, each button says so, and the keyboard keeps its place", async ({ page }) => {
  await makeLogins();
  await signIn(page, OWNER);
  await page.goto(DEALER_PAGE);
  // As when they sign out on another device.
  await prisma.user.update({ where: { email: OWNER }, data: { sessionVersion: { increment: 1 } } });
  const problem = switchOf(page).getByRole("alert").filter({ hasText: "You aren't signed in any more. Load the page again." });

  await button(page, "Set to payment due").focus();
  await page.keyboard.press("Enter");
  await expect(problem).toHaveCount(1);
  await expect(problem).toBeVisible();
  await expect(button(page, "Set to payment due")).toBeFocused();

  await button(page, "Pause website").focus();
  await page.keyboard.press("Enter");
  await expect(page.getByRole("heading", { name: "Pause this website?" })).toBeFocused();
  await page.keyboard.press("Tab");
  await expect(button(page, "Pause website")).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(problem).toHaveCount(2);
  await expect(button(page, "Pause website")).toBeFocused();

  await expect(stateNow(page)).toContainText("Active");
  expect([await prisma.dealerAccount.count(), await prisma.ownerAction.count()]).toEqual([0, 0]);
});

/** The state can be changed but not read: whoever reads it without the lock of a change gets an error. */
async function withUnreadableState(run: () => Promise<void>) {
  const sql = async (...statements: string[]) => { for (const statement of statements) await prisma.$executeRawUnsafe(statement); };
  await prisma.dealerAccount.upsert({ where: { dealerSlug }, create: { dealerSlug }, update: {} });
  await sql(
    `ALTER TABLE "DealerAccount" RENAME TO "DealerAccountAway"`,
    `CREATE FUNCTION only_with_lock() RETURNS boolean VOLATILE LANGUAGE plpgsql AS $$ BEGIN
       IF NOT EXISTS (SELECT 1 FROM pg_locks WHERE locktype = 'advisory' AND objid::bigint = hashtext('website-state:${dealerSlug}')::bigint & 4294967295) THEN RAISE 'not now'; END IF; RETURN true; END $$`,
    `CREATE VIEW "DealerAccount" AS SELECT * FROM "DealerAccountAway" WHERE only_with_lock()`,
  );
  try {
    await run();
  } finally {
    await sql(`DROP VIEW "DealerAccount"`, `DROP FUNCTION only_with_lock()`, `ALTER TABLE "DealerAccountAway" RENAME TO "DealerAccount"`);
  }
}

test("a change that worked says so, also while the state can't be read", async ({ page }) => {
  await makeLogins();
  await signIn(page, OWNER);
  await withUnreadableState(async () => {
    await page.goto(DEALER_PAGE);
    await expect(stateNow(page)).toHaveText("Not known");
    await button(page, "Pause website").click();
    await button(page, "Pause website").click();
    await expect(stateNow(page)).toHaveText(/^Not known ?Saved\.$/);
    await expect(page.getByRole("heading", { name: "Pause this website?" })).toHaveCount(0);
    await expect(page.getByRole("heading", { name: "Website", exact: true })).toBeFocused();
    expect(await changes()).toEqual(["PAUSED"]);
    await button(page, "Set to payment due").click();
    await expect.poll(changes).toEqual(["PAUSED", "PAYMENT_DUE"]);
    await expect(page.getByRole("heading", { name: "Website", exact: true })).toBeFocused();
    await expect(stateNow(page)).toHaveText(/^Not known ?Saved\.$/);
    // One that fails afterwards doesn't look saved.
    await prisma.user.update({ where: { email: OWNER }, data: { sessionVersion: { increment: 1 } } });
    await button(page, "Set to active").click();
    await expect(switchOf(page).getByText("You aren't signed in any more.")).toBeVisible();
    await expect(stateNow(page)).toHaveText("Not known");
  });
  await signIn(page, OWNER);
  // Once it can be read again, the state itself says it.
  await page.goto(DEALER_PAGE);
  await expect(stateNow(page)).toHaveText(/^Payment due/);
  await expect(stateNow(page)).not.toContainText("Saved.");
});

test("two owners at once each see what is true afterwards, and a dealer can't use the switch", async ({ page, context, browser, playwright }) => {
  await makeLogins();
  await signIn(page, OWNER);
  await page.goto(DEALER_PAGE);
  const other = await context.newPage();
  await other.goto(DEALER_PAGE);
  const sent = page.waitForRequest((request) => request.method() === "POST");
  await button(page, "Set to payment due").click();
  await expect(stateNow(page)).toContainText("Payment due");
  // The other one's page still says that it is active. The same once more changes nothing.
  await button(other, "Set to payment due").click();
  await expect(stateNow(other)).toContainText("Payment due");
  expect(await changes()).toEqual(["PAYMENT_DUE"]);
  await button(other, "Set to active").click();
  await expect(stateNow(other)).toContainText("Active");
  await button(page, "Pause website").click();
  await button(page, "Pause website").click();
  await expect(stateNow(page)).toContainText("Paused");
  expect(await changes()).toEqual(["PAYMENT_DUE", "ACTIVE", "PAUSED"]);

  const dealerContext = await browser.newContext();
  const dealerPage = await dealerContext.newPage();
  await signIn(dealerPage, DEALER);
  expect((await dealerPage.goto(DEALER_PAGE))!.status()).toBe(404);
  const request = await sent;
  const headers = { "next-action": request.headers()["next-action"], "content-type": request.headers()["content-type"], accept: "text/x-component", origin: APP };
  const stranger = await playwright.request.newContext();
  const press = async (from: typeof context) => {
    const session = (await from.cookies()).find(({ name }) => name === "__Host-session")!;
    const answer = await stranger.post(DEALER_PAGE, { data: request.postDataBuffer()!, headers: { ...headers, cookie: `${session.name}=${session.value}` }, maxRedirects: 0 });
    return answer.text();
  };
  expect(await press(dealerContext)).toContain("aren't signed in any more");
  expect(await changes()).toHaveLength(3);
  // The same request does it for the owner, so the dealer's wasn't refused for being malformed.
  await press(context);
  expect(await changes()).toEqual(["PAYMENT_DUE", "ACTIVE", "PAUSED", "PAYMENT_DUE"]);
  await stranger.dispose();
  await dealerContext.close();
});

const CONTACT = "accounts-and-billing@dealer-websites.platform.example.com";

test("a dealer sees on every page that a payment is late or the website is paused, and still opens what they had", async ({ page, browser }) => {
  const { lead, creditApp } = await makeApplication();
  await makeLogins();
  await signIn(page, DEALER);
  const errors = collectErrors(page);
  const notice = (name: string) => page.getByRole("region", { name, exact: true });
  const pages = [`${APP}/portal`, `${APP}/portal/leads/${lead.id}`];
  for (const url of pages) {
    await page.goto(url);
    await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
    for (const name of ["Payment due", "Paused"]) await expect(notice(name)).toHaveCount(0);
  }

  const states = [
    ["PAYMENT_DUE", "Payment due", `Your payment is late. Please contact us at ${CONTACT} to keep your website on.`],
    ["PAUSED", "Paused", `Your website is paused. Shoppers can't see it, and no new leads come in. Please contact us at ${CONTACT} to turn it back on.`],
  ] as const;
  for (const [websiteState, label, words] of states) {
    await prisma.dealerAccount.upsert({ where: { dealerSlug }, create: { dealerSlug, websiteState }, update: { websiteState } });
    for (const width of [320, 375, 1440]) {
      await page.setViewportSize({ width, height: 900 });
      for (const url of pages) {
        await page.goto(url);
        await expect(notice(label)).toBeInViewport({ ratio: 1 });
        expect((await notice(label).locator("p").allInnerTexts()).slice(1).join(" ")).toBe(words);
        expect(await page.evaluate(() => document.documentElement.scrollWidth), `${url} at ${width}`).toBe(width);
      }
    }
  }
  // Paused, and the application still opens.
  await button(page, "View credit application").click();
  await expect(page.getByText("742 Zephyrquarry Ln", { exact: false })).toBeVisible();
  expect(await prisma.creditAppAccess.findMany()).toMatchObject([{ creditAppId: creditApp.id, part: "DETAILS" }]);
  expect(errors).toEqual([]);

  // Nobody else hears of it: not at the login or its second step, not the owner, and no shopper.
  const strangers = await browser.newContext();
  const other = await strangers.newPage();
  const expectSilence = async () => expect(await other.content()).not.toMatch(/payment is late|payment due|website is paused|accounts-and-billing/i);
  await other.goto(`${APP}/login`);
  await expectSilence();
  await fillLogin(other, DEALER);
  await expect(other.getByRole("heading", { name: "Enter your code" })).toBeVisible();
  await expectSilence();
  await signIn(other, OWNER);
  await other.goto(pages[1]);
  await expect(other.getByRole("heading", { level: 1 })).toBeVisible();
  await expectSilence();
  await expectStatus(page, 503);
  await other.goto(SITE);
  await expect(plainPage(other)).toBeVisible();
  await expectSilence();
  await prisma.dealerAccount.update({ where: { dealerSlug }, data: { websiteState: "PAYMENT_DUE" } });
  await expectStatus(page, 200);
  for (const path of ["/", "/contact", "/finance", "/privacy", CAR]) {
    expect((await other.goto(SITE + path))!.status(), path).toBe(200);
    await expectSilence();
  }
  await strangers.close();
});

test.describe("without JavaScript, as when the scripts haven't loaded yet", () => {
  test.use({ javaScriptEnabled: false });
  test("the buttons that need no question work, and the page says what happened", async ({ page }) => {
    await makeLogins();
    await signIn(page, OWNER);
    await page.goto(DEALER_PAGE);
    await button(page, "Set to payment due").click();
    await expect(stateNow(page)).toHaveText(/^Payment due.*This can take up to a minute\.$/);
    await button(page, "Set to active").click();
    await expect(stateNow(page)).toHaveText(/^Active/);
    expect(await changes()).toEqual(["PAYMENT_DUE", "ACTIVE"]);
  });
});
