import { expect, test, type Page } from "@playwright/test";
import { prisma } from "@/db/client";
import {
  byVin, collectErrors, comeBack, emptyMailbox, hasEmails, makeOld, readEmail, readHeldNotice, seedInventory, typeLikePeople,
} from "./helpers";

const CAR = "/cars/2020-honda-civic-000001";
const PHONE = "(503) 386-2867";
const CONFIRMATION = "Thanks, Testy. We're sending a reply to testy@example.com.";
const VEHICLE_CONSENT = "Text me about this vehicle. Message and data rates may apply. Reply STOP to opt out.";
const REQUEST_CONSENT = "Text me about my request. Message and data rates may apply. Reply STOP to opt out.";

const main = (page: Page) => page.locator("main");
const field = (page: Page, label: string) => main(page).getByRole("textbox", { name: label });
const submit = (page: Page, name: string) => main(page).getByRole("button", { name, exact: true });
const confirmation = (page: Page) => main(page).getByText(CONFIRMATION);

const phoneBesideConfirmation = (page: Page) =>
  page.locator("main section").filter({ hasText: CONFIRMATION }).locator('a[href="tel:+15033862867"]');

async function fillContact(page: Page, email = "testy@example.com") {
  await field(page, "First name").fill("Testy");
  await field(page, "Last name").fill("McSample");
  await field(page, "Email").fill(email);
  await typeLikePeople(page);
}

test.beforeEach(seedInventory);
test.beforeAll(emptyMailbox);
test.afterAll(() => prisma.$disconnect());

test("a question about a car is saved and confirmed", async ({ page }) => {
  const errors = collectErrors(page);
  await page.goto(CAR);
  await expect(page.getByLabel(VEHICLE_CONSENT)).not.toBeChecked();
  await fillContact(page);
  await field(page, "Phone").fill("503-555-0100");
  await field(page, "Message").fill("Can I see it on Saturday?");
  await page.getByLabel(VEHICLE_CONSENT).check();
  await submit(page, "Check availability").click();

  await expect(confirmation(page)).toBeVisible();
  await expect(page.locator("div:focus")).toContainText(CONFIRMATION);
  expect(page.url()).not.toContain("testy");

  const car = await prisma.vehicle.findUniqueOrThrow({ where: byVin("01") });
  expect(await prisma.lead.findMany()).toEqual([
    expect.objectContaining({
      type: "VEHICLE",
      vehicleId: car.id,
      phone: "503-555-0100",
      message: "Can I see it on Saturday?",
      smsConsent: true,
    }),
  ]);
  expect(errors).toEqual([]);
});

test("a question about a car sends the reply, the ADF and the dealer's alert", async ({ page }) => {
  await page.goto(CAR);
  await fillContact(page);
  await field(page, "Phone").fill("503-555-0100");
  await field(page, "Message").fill("Can I see it on Saturday?");
  await submit(page, "Check availability").click();
  await expect(confirmation(page)).toBeVisible();
  const { id } = await prisma.lead.findFirstOrThrow();

  const reply = await readEmail(id, "reply");
  expect(reply).toContain(
    "From: A&A MOTOR PDX <sales@platform.example.com>\nTo: testy@example.com\nReply-To: dealer@example.com\n" +
      "Subject: About the 2020 Honda Civic",
  );
  expect(reply).toContain("This is A&A MOTOR PDX, writing back about the 2020 Honda Civic");

  const adf = await readEmail(id, "adf");
  expect(adf).toContain("<vin>TSTSAMPLE00000001</vin>");
  expect(adf).toContain("<email>testy@example.com</email>");

  const alert = await readEmail(id, "alert");
  expect(alert).toContain("To: dealer@example.com\nReply-To: testy@example.com\nSubject: New VEHICLE lead: Testy McSample — 2020 Honda Civic");
  expect(alert).toContain("> Can I see it on Saturday?");
  expect(alert).not.toContain("NOT ANSWERED");

  await expect
    .poll(() => prisma.lead.findUnique({ where: { id } }))
    .toMatchObject({ replyStatus: "SENT", replySource: "TEMPLATE", adfStatus: "SENT", dealerAlertStatus: "SENT", lastError: null, nextAttemptAt: null });
  const { createdAt, replySentAt } = await prisma.lead.findUniqueOrThrow({ where: { id } });
  expect(replySentAt!.getTime() - createdAt.getTime()).toBeLessThan(30_000);
});

test("errors appear at their fields, keep what was typed and move focus to the first", async ({ page }) => {
  await page.goto(CAR);
  await field(page, "Last name").fill("McSample");
  await field(page, "Email").fill("testy@");
  await field(page, "Phone").fill("503-555-0100");
  await field(page, "Message").fill("Hello");
  await page.getByLabel(VEHICLE_CONSENT).check();
  await submit(page, "Check availability").click();

  await expect(main(page).getByRole("alert")).toHaveText("Please check 2 fields below.");
  await expect(field(page, "First name")).toBeFocused();
  await expect(field(page, "First name")).toHaveAccessibleDescription("Enter your first name");
  await expect(field(page, "Email")).toHaveAccessibleDescription("Enter an email address like name@example.com");
  await expect(field(page, "Last name")).not.toHaveAttribute("aria-invalid");
  await expect(field(page, "Email")).toHaveValue("testy@");
  await expect(field(page, "Message")).toHaveValue("Hello");
  await expect(page.getByLabel(VEHICLE_CONSENT)).toBeChecked();
  expect(await prisma.lead.count()).toBe(0);

  await fillContact(page);
  await submit(page, "Check availability").click();
  await expect(confirmation(page)).toBeVisible();
  expect(await prisma.lead.count()).toBe(1);
});

test("a double click sends one lead, and the button shows it is sending", async ({ page }) => {
  let requests = 0;
  await page.route(`**${CAR}`, async (route) => {
    if (route.request().method() === "POST") {
      requests++;
      await new Promise((resolve) => setTimeout(resolve, 500));
    }
    await route.continue();
  });
  await page.goto(CAR);
  await fillContact(page);
  await submit(page, "Check availability").dblclick();
  await expect(submit(page, "Sending…")).toHaveAttribute("aria-disabled", "true");
  await submit(page, "Sending…").click({ force: true });
  await expect(confirmation(page)).toBeVisible();
  expect(requests).toBe(1);
  expect(await prisma.lead.count()).toBe(1);
});

test("another message can be sent after the first", async ({ page }) => {
  await page.goto(CAR);
  await fillContact(page);
  await submit(page, "Check availability").click();
  await main(page).getByRole("link", { name: "Send another message" }).click();
  await expect(field(page, "First name")).toBeFocused();
  await expect(field(page, "First name")).toHaveValue("");
  await fillContact(page);
  await field(page, "Message").fill("A second question");
  await submit(page, "Check availability").click();
  await expect(confirmation(page)).toBeVisible();
  expect(await prisma.lead.count()).toBe(2);
});

test("a new message can be sent after leaving the page and coming back", async ({ page }) => {
  await page.goto(CAR);
  await fillContact(page);
  await submit(page, "Check availability").click();
  await expect(confirmation(page)).toBeVisible();
  await page.getByRole("link", { name: "All vehicles" }).click();
  await expect(page.locator("#cars")).toBeVisible();
  await page.goBack();

  await fillContact(page);
  await field(page, "Message").fill("A second question");
  await submit(page, "Check availability").click();
  await expect(confirmation(page)).toBeVisible();
  expect(await prisma.lead.count()).toBe(2);
});

test("every page view has its own key", async ({ page }) => {
  const key = () => page.locator('input[name="idempotencyKey"]').inputValue();
  await page.goto(CAR);
  const first = await key();
  await page.reload();
  expect(await key()).not.toBe(first);
});

test("a lost connection keeps the form and offers the phone number", async ({ page }) => {
  await page.goto(CAR);
  await fillContact(page);
  await page.route(`**${CAR}`, (route) => route.abort());
  await submit(page, "Check availability").click();
  await expect(main(page).getByRole("alert")).toContainText(`call us at ${PHONE}`);
  await expect(main(page).getByRole("alert").locator("p")).toBeFocused();
  await expect(field(page, "Email")).toHaveValue("testy@example.com");

  await page.unroute(`**${CAR}`);
  await submit(page, "Check availability").click();
  await expect(confirmation(page)).toBeVisible();
});

/** Lets the server finish the next submit, then drops its answer. */
async function loseNextAnswer(page: Page) {
  await page.route(
    `**${CAR}`,
    async (route) => {
      await route.fetch();
      await route.abort();
    },
    { times: 1 },
  );
}

test.describe("when a lead is saved but the answer is lost", () => {
  test.beforeEach(async ({ page }) => {
    await page.goto(CAR);
    await fillContact(page, "tesyt@example.com");
    await loseNextAnswer(page);
    await submit(page, "Check availability").click();
    await expect(main(page).getByRole("alert")).toContainText(`call us at ${PHONE}`);
    expect(await prisma.lead.count()).toBe(1);
  });

  test("sending the same again confirms that lead", async ({ page }) => {
    await submit(page, "Check availability").click();
    await expect(main(page).getByText("We're sending a reply to tesyt@example.com.")).toBeVisible();
    expect(await prisma.lead.count()).toBe(1);
  });

  test("a corrected message is saved, once, and confirmed with its own address", async ({ page }) => {
    await field(page, "Email").fill("testy@example.com");
    await loseNextAnswer(page);
    await submit(page, "Check availability").click();
    await expect.poll(() => prisma.lead.count()).toBe(2);
    await expect(submit(page, "Check availability")).toBeVisible();
    await submit(page, "Check availability").dblclick();
    await expect(confirmation(page)).toBeVisible();
    const leads = await prisma.lead.findMany({ orderBy: { createdAt: "asc" } });
    expect(leads.map((lead) => lead.email)).toEqual(["tesyt@example.com", "testy@example.com"]);
  });
});

test("asking for texts without a phone number is pointed out at the phone field", async ({ page }) => {
  await page.goto(CAR);
  await fillContact(page);
  await page.getByLabel(VEHICLE_CONSENT).check();
  await submit(page, "Check availability").click();
  await expect(field(page, "Phone")).toBeFocused();
  await expect(field(page, "Phone")).toHaveAccessibleDescription(
    "Enter a phone number to get texts, or untick the box below",
  );
  await expect(page.getByLabel(VEHICLE_CONSENT)).toBeChecked();
  expect(await prisma.lead.count()).toBe(0);
});

for (const [url, button] of [[CAR, "Check availability"], ["/contact", "Send message"]]) {
  test(`the phone number appears once beside the confirmation: ${url}`, async ({ page }) => {
    await page.goto(url);
    await fillContact(page);
    await submit(page, button).click();
    await expect(confirmation(page)).toBeVisible();
    await expect(phoneBesideConfirmation(page)).toHaveCount(1);
  });
}

test("a sold car's form asks about similar cars", async ({ page }) => {
  await prisma.vehicle.update({ where: byVin("01"), data: { status: "SOLD", soldAt: new Date() } });
  await page.goto(CAR);
  await expect(page.getByRole("heading", { name: "Ask about similar cars" })).toBeVisible();
  await expect(page.getByLabel(REQUEST_CONSENT)).not.toBeChecked();
  await expect(main(page)).not.toContainText(/available|availability/i);
  await fillContact(page);
  await submit(page, "Ask about similar cars").click();
  await expect(confirmation(page)).toBeVisible();
  await expect(main(page)).not.toContainText(/available|availability/i);
  expect(await prisma.lead.count({ where: { type: "VEHICLE" } })).toBe(1);
});

test("a car to sell is saved with its details", async ({ page }) => {
  await page.goto("/sell");
  await expect(page.getByLabel(REQUEST_CONSENT)).not.toBeChecked();
  await submit(page, "Send car details").click();
  await expect(field(page, "Year")).toBeFocused();
  await expect(main(page).getByRole("alert")).toHaveText("Please check 7 fields below.");

  await field(page, "Year").fill("2015");
  await field(page, "Make").fill("Subaru");
  await field(page, "Model").fill("Outback");
  await field(page, "Mileage").fill("98,400");
  await fillContact(page);
  await submit(page, "Send car details").click();
  await expect(confirmation(page)).toBeVisible();
  await expect(phoneBesideConfirmation(page)).toHaveCount(1);
  expect(await prisma.lead.findFirst()).toMatchObject({
    type: "TRADE",
    tradeInfo: { year: 2015, make: "Subaru", model: "Outback", mileage: 98400 },
  });
});

test("a message from the contact page is saved", async ({ page }) => {
  await page.goto("/contact");
  await expect(page.getByLabel(REQUEST_CONSENT)).not.toBeChecked();
  await fillContact(page);
  await submit(page, "Send message").click();
  await expect(confirmation(page)).toBeVisible();
  expect(await prisma.lead.findFirst()).toMatchObject({ type: "CONTACT", vehicleId: null });
});

test("people cannot reach the honeypot", async ({ page }) => {
  await page.goto("/contact");
  const honeypot = page.locator('input[name="website"]');
  await expect(honeypot).toBeHidden();
  await expect(page.getByRole("textbox", { name: "Leave this empty" })).toHaveCount(0);
  await field(page, "First name").focus();
  const visited: (string | null)[] = [];
  for (let i = 0; i < 12; i++) {
    visited.push(await page.evaluate(() => document.activeElement?.getAttribute("name") ?? null));
    await page.keyboard.press("Tab");
  }
  expect(visited).toEqual(expect.arrayContaining(["firstName", "lastName", "email", "phone", "message", "smsConsent"]));
  expect(visited).not.toContain("website");
});

/** What every held form answers. It must not speak of an email. */
async function expectHeld(page: Page, text = "Thanks, Testy. We have your message.") {
  await expect(main(page).getByText(text)).toBeVisible();
  await expect(main(page).getByText("For a quick answer, call us at").getByRole("link", { name: PHONE })).toHaveAttribute("href", "tel:+15033862867");
  await expect(main(page)).not.toContainText(/sending a reply|testy@example\.com/);
}
const tokensSent = (page: Page) => {
  const tokens: string[] = [];
  page.on("request", (request) => {
    const token = /name="(?:_?\d+_)*formToken"\r\n\r\n([^\r]*)/.exec(request.postData() ?? "");
    if (token) tokens.push(token[1]);
  });
  return tokens;
};

for (const [url, button] of [[CAR, "Check availability"], ["/contact", "Send message"], ["/sell", "Send car details"]]) {
  test(`a form with its hidden field filled is held: ${url}`, async ({ page, request }) => {
    await emptyMailbox();
    await page.goto(url);
    if (url === "/sell") for (const [label, text] of [["Year", "2015"], ["Make", "Subaru"], ["Model", "Outback"], ["Mileage", "9"]]) await field(page, label).fill(text);
    await fillContact(page);
    await page.locator('input[name="website"]').evaluate((input: HTMLInputElement) => void (input.value = "https://spam.example.com"));
    await submit(page, button).click();
    await expectHeld(page);
    await expect(page.locator("div:focus")).toContainText("Thanks, Testy");
    const { id, heldReason } = await prisma.lead.findFirstOrThrow();
    expect(heldReason).toBe("HIDDEN_FIELD");

    const job = await request.get("/api/cron/retry-leads", { headers: { authorization: "Bearer e2e-cron-secret" } });
    // The other one is for the owner: here no other job ever ran.
    expect(await job.json()).toEqual({ leads: 0, notices: 2, visitorKeys: 0 });
    expect(await hasEmails(id)).toBe(false);
    const notice = await readHeldNotice();
    expect(notice).toContain("To: dealer@example.com\nSubject: 1 lead held on your website");
    expect(notice).toContain("https://app.platform.example.com/portal");
    expect(notice).not.toMatch(/testy|McSample|spam\.example/i);
  });
}

test("a page that comes back from the browser's memory gets a new token, and its form is sent on", async ({ page }) => {
  const tokens = tokensSent(page);
  await page.goto(CAR);
  const first = await page.locator('input[name="formToken"]').inputValue();
  await fillContact(page);
  await comeBack(page);
  // At once: the form waits by itself until the new token counts.
  await submit(page, "Check availability").click();
  await expect(confirmation(page)).toBeVisible();
  expect(tokens).toHaveLength(1);
  expect(tokens[0]).not.toBe(first);
  expect((await prisma.lead.findFirstOrThrow()).heldReason).toBeNull();
});

test("a copy of the page from yesterday gets a new token, and its form is sent on", async ({ page }) => {
  const tokens = tokensSent(page);
  const old = await makeOld(page, CAR);
  await page.goto(CAR);
  expect(await page.locator('input[name="formToken"]').inputValue()).toBe(old);
  await fillContact(page);
  await submit(page, "Check availability").click();
  await expect(confirmation(page)).toBeVisible();
  expect(tokens).toHaveLength(1);
  expect(tokens[0]).not.toBe(old);
  expect((await prisma.lead.findFirstOrThrow()).heldReason).toBeNull();
});

test("a page that stayed open overnight gets a new token as soon as somebody looks at it", async ({ page }) => {
  await page.goto(CAR);
  await fillContact(page);
  let requests = 0;
  page.on("request", (request) => void (request.url().endsWith("/api/form-token") && requests++));
  const look = () => page.evaluate(() => void document.dispatchEvent(new Event("visibilitychange")));
  await look();
  await page.clock.setFixedTime(Date.now() + 13 * 60 * 60 * 1000);
  expect(requests).toBe(0);
  const answer = page.waitForResponse("**/api/form-token");
  await look();
  await answer;
  expect(requests).toBe(1);
});

test("without a connection for a new token the form still goes out", async ({ page }) => {
  await page.goto(CAR);
  await fillContact(page);
  let requests = 0;
  await page.route("**/api/form-token", (route) => (requests++, route.abort()));
  await page.evaluate(() => void window.dispatchEvent(new PageTransitionEvent("pageshow", { persisted: true })));
  await submit(page, "Check availability").click();
  await expect(confirmation(page)).toBeVisible();
  expect(requests).toBeGreaterThan(0);
  expect(await prisma.lead.count()).toBe(1);
});

test("a new token that never arrives doesn't keep the form from going out", async ({ page }) => {
  let requests = 0;
  await page.route("**/api/form-token", () => void requests++); // and no answer
  await page.goto(CAR);
  await fillContact(page);
  await page.evaluate(() => void window.dispatchEvent(new PageTransitionEvent("pageshow", { persisted: true })));
  await submit(page, "Check availability").click();
  await expect(confirmation(page)).toBeVisible({ timeout: 8_000 });
  expect(requests).toBe(1);
  expect((await prisma.lead.findFirstOrThrow()).heldReason).toBeNull();
});

test("a token is given only on a dealer's site, and never from a cache", async ({ request }) => {
  const response = await request.get("/api/form-token");
  expect(response.headers()["cache-control"]).toBe("no-store");
  expect(await response.text()).toMatch(/^[0-9a-z]+\.[\w-]{43}$/);
  for (const host of ["app.localhost:3100", "unknown.example.com"]) {
    expect((await request.get("/api/form-token", { headers: { host } })).status(), host).toBe(404);
  }
});

test("a refused form says so with the whole phone number on one line", async ({ page }) => {
  await prisma.lead.createMany({
    data: Array.from({ length: 20 }, (_, i) => ({
      dealerSlug: "aamotorpdx", type: "CONTACT" as const, idempotencyKey: `refused-${i}`, firstName: "Testy", lastName: "McSample", email: "testy@example.com", nextAttemptAt: null,
    })),
  });
  await page.setViewportSize({ width: 375, height: 812 });
  await page.goto("/contact");
  await fillContact(page);
  await submit(page, "Send message").click();
  const message = main(page).getByText(`We already have several messages from you. Please call us at ${PHONE} and we can talk it through.`);
  await expect(message).toBeVisible();
  expect(await message.getByText(PHONE, { exact: true }).evaluate((number) => number.getClientRects().length)).toBe(1);
});

test("only the dealer's public details reach the browser", async ({ request }) => {
  for (const url of [CAR, "/contact", "/sell"]) {
    expect(await (await request.get(url)).text(), url).not.toMatch(/TODO_FROM_OWNER|notifyEmails|leadEmail/);
  }
});

test.describe("without JavaScript", () => {
  test.use({ javaScriptEnabled: false });

  test("the form shows errors with what was typed, then saves the lead", async ({ page }) => {
    await page.goto(CAR);
    await fillContact(page, "testy@");
    await field(page, "Message").fill("Hello");
    await submit(page, "Check availability").click();
    await expect(field(page, "Email")).toHaveAccessibleDescription("Enter an email address like name@example.com");
    await expect(field(page, "Email")).toBeInViewport();
    await expect(field(page, "First name")).toHaveValue("Testy");
    await expect(field(page, "Message")).toHaveValue("Hello");
    expect(await prisma.lead.count()).toBe(0);

    await field(page, "Email").fill("testy@example.com");
    await submit(page, "Check availability").click();
    await expect(confirmation(page)).toBeInViewport();
    expect(page.url()).not.toContain("testy");
    expect(await prisma.lead.count()).toBe(1);

    await main(page).getByRole("link", { name: "Send another message" }).click();
    await expect(submit(page, "Check availability")).toBeVisible();
  });

  test("an old copy of the page, and a form sent at once, are held", async ({ page }) => {
    await makeOld(page, CAR);
    await page.goto(CAR);
    await fillContact(page);
    await submit(page, "Check availability").click();
    await expectHeld(page);

    await page.goto("/contact");
    for (const [label, text] of [["First name", "Testy"], ["Last name", "McSample"], ["Email", "testy@example.com"]]) await field(page, label).fill(text);
    await submit(page, "Send message").click();
    await expectHeld(page);
    const leads = await prisma.lead.findMany({ orderBy: { createdAt: "asc" } });
    expect(leads.map(({ heldReason }) => heldReason)).toEqual(["TOO_OLD", "TOO_FAST"]);
  });

  test("going back, correcting the address and sending again saves the correction", async ({ page }) => {
    await page.goto(CAR);
    await fillContact(page, "tesyt@example.com");
    await submit(page, "Check availability").click();
    await expect(main(page).getByText("We're sending a reply to tesyt@example.com.")).toBeVisible();
    await page.goBack();
    await fillContact(page);
    await submit(page, "Check availability").click();
    await expect(confirmation(page)).toBeVisible();
    const leads = await prisma.lead.findMany({ orderBy: { createdAt: "asc" } });
    expect(leads.map((lead) => lead.email)).toEqual(["tesyt@example.com", "testy@example.com"]);
  });
});
