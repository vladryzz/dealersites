import { readdir, readFile, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { expect, test, type Page } from "@playwright/test";
import { decryptPII } from "@/credit/crypto";
import type { CreditAppDetails } from "@/credit/schema";
import { prisma } from "@/db/client";
import { resetDb } from "../tests/helpers/db";
import { collectErrors, comeBack, emptyMailbox, hasEmails, readEmail, typeLikePeople } from "./helpers";

const PHONE = "(503) 386-2867";
const CONFIRMATION = "Thanks, Testy. We received your application and we're sending a confirmation to testy@example.com.";
const AUTHORIZATION = "I authorize A&A MOTOR PDX and its lenders to check my credit and verify my employment, and accept the Privacy Policy.";
/** Published by the Social Security Administration as a specimen. */
const SSN = "219-09-9999";
/**
 * Whatever of the application must never leave it, in the forms it is typed and stored in. The short numbers not within
 * longer ones: the names of the app's own files hold some, such as 7856-6594051984040848.js.
 */
const SECRETS = /219-?09-?9999|07231984|19840723|(?<!\d)(?:1984|43,?217|12,?389)(?!\d)|Zephyrquarry|ZQ4471902|Fakecorp|Outbackish/;
/** An address as it is and decoded: in "born%201984" the year follows a digit. */
const readable = (url: string) => {
  try {
    return `${url}\n${decodeURIComponent(url.replaceAll("+", " "))}`;
  } catch {
    return url;
  }
};
const SCANS = path.join(import.meta.dirname, "../.id-scans-e2e");

const main = (page: Page) => page.locator("main");
const field = (page: Page, label: string | RegExp) => main(page).getByLabel(label);
const press = (page: Page, name: string) => main(page).getByRole("button", { name, exact: true }).click();
const heading = (page: Page, name: string) => main(page).getByRole("heading", { level: 2, name, exact: true });
const choose = (page: Page, group: string, option: string) =>
  main(page).getByRole("radiogroup", { name: group }).getByText(option, { exact: true }).click();

/** A drawing that looks nothing like a real document, as a PNG of the given width. */
async function drawnPhoto(page: Page, width = 3200): Promise<Buffer> {
  const url = await page.evaluate((w) => {
    const canvas = document.createElement("canvas");
    canvas.width = w;
    canvas.height = Math.round(w * 0.63);
    const context = canvas.getContext("2d")!;
    context.fillStyle = "#c9bfae";
    context.fillRect(0, 0, canvas.width, canvas.height);
    context.fillStyle = "#4a443a";
    context.font = `${w / 14}px sans-serif`;
    context.fillText("SAMPLE, NOT AN ID", w / 12, w / 4);
    return canvas.toDataURL("image/png");
  }, width);
  return Buffer.from(url.split(",")[1], "base64");
}

const addScan = (page: Page, buffer: Buffer, name = "holiday in Testville.png") =>
  main(page).locator("#idScan").setInputFiles({ name, mimeType: "image/png", buffer });

async function fillYou(page: Page) {
  await field(page, "First name").fill("Testy");
  await field(page, "Last name").fill("McSample");
  await field(page, /^Phone/).fill("503-555-0100");
  await field(page, "Email").fill("testy@example.com");
  await field(page, /^Date of birth/).fill("07231984");
  await press(page, "Continue");
}
async function fillHome(page: Page) {
  await field(page, "Street address").fill("742 Zephyrquarry Ln");
  await field(page, "City").fill("Imaginaryville");
  await field(page, "State").selectOption("OR");
  await field(page, "ZIP code").fill("97299");
  await choose(page, "Do you rent or own?", "Rent");
  await choose(page, "Time at this address", "2 to 5 years");
  await press(page, "Continue");
}
async function fillWork(page: Page) {
  await choose(page, "Work status", "Employed");
  await choose(page, "Time at this job", "Over 5 years");
  await field(page, /^Employer/).fill("Fakecorp Widgets");
  await field(page, /^Monthly income/).fill("43217");
  await press(page, "Continue");
}
async function fillCredit(page: Page) {
  await field(page, /^Down payment/).fill("$12,389");
  await main(page).getByRole("textbox", { name: "Social Security number" }).fill("219099999");
  await press(page, "Continue");
}
/** From the first step to the review, without anything for the ID step. */
async function fillAll(page: Page, open = () => page.goto("/finance") as Promise<unknown>) {
  await open();
  await fillYou(page);
  await fillHome(page);
  await press(page, "Skip this step");
  await fillWork(page);
  await fillCredit(page);
  await expect(heading(page, "Review and send")).toBeFocused();
}
const agree = async (page: Page) => {
  await main(page).locator("#authorization").check();
  await typeLikePeople(page);
};
const confirmation = (page: Page) => main(page).getByText(CONFIRMATION);

const stored = async () => {
  const app = await prisma.creditApp.findFirstOrThrow({ include: { lead: true } });
  const lead = app.lead!;
  const owner = { dealerSlug: lead.dealerSlug, creditAppId: app.id };
  return { app: { ...app, lead, leadId: lead.id }, owner, details: decryptPII<CreditAppDetails>(app.encrypted, { kind: "credit-app", ...owner }) };
};

const emptyScans = () => rm(SCANS, { recursive: true, force: true });

test.beforeEach(() => resetDb());
test.beforeAll(emptyMailbox);
test.beforeEach(emptyScans);
test.afterAll(async () => {
  await emptyScans();
  await prisma.$disconnect();
});

test("the search for details that got out finds them in an address, and not in the names of our files", () => {
  for (const found of ["07%2F23%2F1984", "year%3D1984", "dob_1984", "born%201984", "income=43%2C217", "down+12389", "742%20Zephyrquarry", "219-09-9999"])
    expect(readable(`https://example.com/?q=${found}`), found).toMatch(SECRETS);
  for (const name of ["7856-6594051984040848.js", "a%2", "1432170.js"]) expect(readable(`https://example.com/${name}`), name).not.toMatch(SECRETS);
});

test("a whole application without an ID photo is saved encrypted, confirmed and announced by email", async ({ page }) => {
  const errors = collectErrors(page);
  const hosts = new Set<string>();
  const urls: string[] = [];
  page.on("request", (request) => {
    urls.push(request.url());
    if (!request.url().startsWith("blob:")) hosts.add(new URL(request.url()).host);
  });
  await fillAll(page);

  const review = main(page).locator("form");
  for (const text of ["Testy McSample", "07/23/1984", "742 Zephyrquarry Ln, Imaginaryville, OR 97299", "2 to 5 years", "$43,217", "$12,389", "•••-••-9999"]) {
    await expect(review.getByText(text, { exact: true })).toBeVisible();
  }
  expect(await page.content()).not.toMatch(/219-?09/);

  await expect(main(page).getByRole("checkbox", { name: AUTHORIZATION })).not.toBeChecked();
  await expect(review.getByRole("link", { name: "Privacy Policy" })).toHaveAttribute("href", "/privacy");
  await press(page, "Send application");
  await expect(main(page).locator("#authorization")).toBeFocused();
  await expect(main(page).locator("#authorization")).toHaveAccessibleDescription("Tick this box to send your application");
  expect(await prisma.lead.count()).toBe(0);

  await field(page, "I have a car to trade in").check();
  await field(page, "Year").fill("2015");
  await field(page, "Make").fill("Subaru");
  await field(page, "Model").fill("Outbackish");
  await field(page, "Mileage").fill("98,765");
  await agree(page);
  await press(page, "Send application");
  await expect(confirmation(page)).toBeVisible();
  await expect(page.locator("div:focus")).toContainText(CONFIRMATION);

  const { app, details } = await stored();
  expect(app.lead).toMatchObject({ type: "FINANCE", firstName: "Testy", email: "testy@example.com", phone: "503-555-0100", message: null, tradeInfo: null });
  expect(app.idScanKey).toBeNull();
  expect(details).toMatchObject({ ssn: SSN, dob: "1984-07-23", monthlyIncome: 43217, downPayment: 12389, trade: { year: 2015, model: "Outbackish" } });
  expect(details.authorization.text).toBe(AUTHORIZATION);

  for (const step of ["reply", "adf", "alert"]) {
    const email = await readEmail(app.leadId, step);
    expect(email, step).not.toMatch(SECRETS);
    expect(email, step).toMatch(/credit application/i);
  }

  // Nothing stays in the browser, and nothing went anywhere else.
  expect(await page.evaluate(() => [localStorage.length, sessionStorage.length, document.cookie])).toEqual([0, 0, ""]);
  expect(await page.evaluate(async () => (await indexedDB.databases()).length)).toBe(0);
  expect(await page.content()).not.toMatch(SECRETS);
  expect(await page.evaluate(() => JSON.stringify(history.state))).not.toMatch(SECRETS);
  expect(urls.map(readable).join("\n")).not.toMatch(SECRETS);
  expect([...hosts]).toEqual(["aamotorpdx.localhost:3100"]);
  expect(await page.context().cookies()).toEqual([]);
  expect(errors).toEqual([]);
});

test("a car's page leads to an application for that car", async ({ page }) => {
  await prisma.vehicle.create({
    data: {
      dealerSlug: "aamotorpdx", vin: "TESTVIN0000000001", stockNumber: "S1", year: 2020, make: "Honda", model: "Civic", trim: "EX",
      price: 18995, mileage: 42100, bodyType: "CAR",
    },
  });
  const car = main(page).getByText("For the 2020 Honda Civic EX", { exact: true });
  await fillAll(page, async () => {
    await page.goto("/cars/2020-honda-civic-000001");
    await main(page).getByRole("link", { name: "Apply for financing" }).click();
    await expect(page).toHaveURL("/finance?car=2020-honda-civic-000001");
    await expect(car).toBeVisible();
    await expect(main(page).getByText("Nothing from your application goes into our emails except your name, email address, phone number and the car you chose.")).toBeVisible();
  });
  await expect(car).toBeVisible();
  await agree(page);
  await press(page, "Send application");
  await expect(confirmation(page)).toBeVisible();
  const { app } = await stored();
  expect(app.lead.vehicleId).toBe((await prisma.vehicle.findFirstOrThrow()).id);
  expect(await readEmail(app.leadId, "adf")).toContain("<vin>TESTVIN0000000001</vin>");
  expect(await readEmail(app.leadId, "alert")).toContain("CAR THEY WANT TO FINANCE\n2020 Honda Civic EX");
  expect(await readEmail(app.leadId, "reply")).not.toContain("Civic");

  // A car that is sold, or never was there, doesn't stop anyone.
  await prisma.vehicle.updateMany({ data: { status: "SOLD", soldAt: new Date() } });
  await page.goto("/cars/2020-honda-civic-000001");
  await expect(main(page).getByRole("link", { name: "Apply for financing" })).toHaveCount(0);
  for (const slug of ["2020-honda-civic-000001", "nope"]) {
    await page.goto(`/finance?car=${slug}`);
    await expect(heading(page, "About you")).toBeVisible();
    await expect(main(page).getByText(/^For the/)).toHaveCount(0);
  }
});

test("a large ID photo is shrunk, loses its name, can be checked and arrives encrypted", async ({ page }) => {
  await page.goto("/finance");
  await fillYou(page);
  await fillHome(page);
  await addScan(page, Buffer.from("<script>alert(1)</script>"), "id.jpg");
  await expect(main(page).getByText("Use a photo (JPEG, PNG or HEIC) or a PDF.")).toBeVisible();
  await addScan(page, await drawnPhoto(page, 6000));
  await expect(main(page).getByRole("status")).toContainText("Photo added");
  const preview = main(page).getByAltText("Your ID as it will be sent");
  await expect(preview).toBeVisible();
  expect(await preview.evaluate((img: HTMLImageElement) => img.naturalWidth)).toBe(2400);
  await field(page, /^License number/).fill("ZQ4471902");
  await press(page, "Continue");
  await fillWork(page);
  await fillCredit(page);
  await agree(page);

  // Playwright can't read the files in a request, so note their names on the way out.
  const names = page.waitForEvent("console", (message) => message.text().startsWith("files:"));
  await page.evaluate(() => {
    const send = window.fetch;
    window.fetch = (input, init) => {
      if (init?.body instanceof FormData) {
        console.info("files:", [...init.body.values()].filter((value) => value instanceof File).map((file) => file.name).join());
      }
      return send(input, init);
    };
  });
  await press(page, "Send application");
  await expect(confirmation(page)).toBeVisible();
  expect((await names).text()).toBe("files: id.jpg");

  const { app, owner, details } = await stored();
  expect(details.licenseNumber).toBe("ZQ4471902");
  const [name] = await readdir(SCANS);
  expect(name).toContain(app.id);
  const { contentType, data } = decryptPII<{ contentType: string; data: string }>(await readFile(path.join(SCANS, name), "utf8"), {
    kind: "id-scan",
    ...owner,
  });
  expect(contentType).toBe("image/jpeg");
  expect(Buffer.from(data, "base64").subarray(0, 3)).toEqual(Buffer.from([0xff, 0xd8, 0xff]));
  for (const step of ["reply", "adf", "alert"]) expect(await readEmail(app.leadId, step)).not.toMatch(SECRETS);

  // Once its time is up, the nightly job deletes both.
  await prisma.creditApp.update({ where: { id: app.id }, data: { purgeAfter: new Date(0) } });
  const purge = (secret: string) => page.request.get("/api/cron/purge-pii", { headers: { authorization: `Bearer ${secret}` } });
  expect((await purge("wrong")).status()).toBe(401);
  expect(await (await purge("e2e-cron-secret")).json()).toEqual({ cleared: 1, scansDeleted: 1, strayScans: 0, loginAttempts: 0, logins: 0, visitorKeys: 0, refusalCounts: 0, failureCounts: 0, failed: 0, left: 0, codes: [] });
  expect(await readdir(SCANS)).toEqual([]);
  expect((await prisma.creditApp.findFirstOrThrow()).encrypted).toBe("");
});

test("a PDF of almost 4 MB gets through, and a larger one is refused before it is sent", async ({ page }) => {
  await fillAll(page);
  await press(page, "Edit Your ID");
  const pdf = (size: number) => Buffer.concat([Buffer.from("%PDF-1.7\n"), Buffer.alloc(size - 9)]);
  await addScan(page, pdf(4 * 1024 * 1024 + 1), "id.pdf");
  await expect(main(page).getByText(/^That file is over 4 MB/)).toBeVisible();
  await expect(main(page).locator("#idScan")).toBeFocused();
  await addScan(page, pdf(4 * 1024 * 1024), "id.pdf");
  await expect(main(page).getByRole("status")).toContainText("PDF added, 4.0 MB");
  await press(page, "Save and review");
  await agree(page);
  await press(page, "Send application");
  await expect(confirmation(page)).toBeVisible();
  expect((await stored()).app.idScanKey).not.toBeNull();
});

test("a HEIC photo that the browser can't open is not sent as it is", async ({ page }) => {
  await fillAll(page);
  await press(page, "Edit Your ID");
  await expect(main(page).locator("#idScan-help")).toHaveText("JPEG, PNG, HEIC or PDF. Large photos are made smaller. A PDF can be up to 4 MB.");
  await addScan(page, Buffer.from("\0\0\0\x18ftypheic\0\0\0\0mif1heic, made in Testville"), "id.heic");
  await expect(main(page).getByText("We can't open this HEIC photo here. Please choose a JPEG or PNG instead.")).toBeVisible();
  await expect(main(page).locator("#idScan")).toBeFocused();
  await expect(main(page).getByRole("status")).toHaveText("");
});

test("when the ID photo can't be stored, the application can go without it", async ({ page }) => {
  await writeFile(SCANS, "a file where the folder should be");
  await fillAll(page);
  await press(page, "Edit Your ID");
  await addScan(page, await drawnPhoto(page, 800));
  await expect(main(page).getByRole("status")).toContainText("Photo added");
  await press(page, "Save and review");
  await agree(page);
  await press(page, "Send application");
  await expect(main(page).getByRole("alert")).toContainText("We could not store your ID photo, so nothing was sent.");
  await expect(main(page).locator("[data-form-error]")).toBeFocused();
  expect(await prisma.lead.count()).toBe(0);
  await press(page, "Send without the photo");
  await expect(confirmation(page)).toBeVisible();
  expect((await stored()).app.idScanKey).toBeNull();
});

test("errors appear at their fields, are announced and take focus", async ({ page }) => {
  await page.goto("/finance");
  await field(page, "Last name").fill("McSample");
  await field(page, "Email").fill("testy@");
  await field(page, /^Date of birth/).fill("02/30/1984");
  await press(page, "Continue");
  await expect(main(page).getByRole("alert")).toHaveText("Please check the marked fields below.");
  await expect(field(page, "First name")).toBeFocused();
  await expect(field(page, "First name")).toHaveAccessibleDescription("Enter your first name");
  await expect(field(page, /^Date of birth/)).toHaveAccessibleDescription("Enter your date of birth as MM/DD/YYYY");
  await expect(field(page, "Email")).toHaveValue("testy@");
  await field(page, "First name").fill("Testy"); // a fixed field says so at once
  await expect(field(page, "First name")).not.toHaveAttribute("aria-invalid");
  await expect(field(page, "Email")).toHaveAttribute("aria-invalid", "true");

  await fillYou(page);
  await expect(heading(page, "Your home")).toBeFocused();
  await expect(heading(page, "Your home")).toHaveAccessibleDescription("Step 2 of 6");
  await field(page, "Street address").fill("742 Zephyrquarry Ln");
  await field(page, "City").fill("Imaginaryville");
  await field(page, "State").selectOption("OR");
  await field(page, "ZIP code").fill("97299");
  await press(page, "Continue");
  await expect(main(page).getByRole("radio", { name: "Rent" })).toBeFocused();
  await expect(main(page).getByRole("radiogroup", { name: "Do you rent or own?" })).toHaveAccessibleDescription("Choose one");
  await page.keyboard.press("Space");
  await expect(main(page).getByRole("radio", { name: "Rent" })).toBeChecked();
});

test("errors stay until their field is really edited", async ({ page }) => {
  await page.goto("/finance");
  const invalid = main(page).locator('[aria-invalid="true"]');
  const alert = main(page).getByRole("alert");
  await press(page, "Continue");
  await expect(invalid).toHaveCount(4);
  for (let i = 0; i < 8; i++) await page.keyboard.press("Tab");
  await expect(invalid).toHaveCount(4);
  await expect(alert).toHaveText("Please check the marked fields below.");

  // Leaving a field may write its value differently, which fixes nothing.
  const dob = field(page, /^Date of birth/);
  await dob.fill("01012020");
  await dob.press("Enter");
  await expect(invalid).toHaveCount(4);
  await dob.focus();
  await page.keyboard.press("Tab");
  await expect(dob).toHaveValue("01/01/2020");
  await expect(dob).toHaveAccessibleDescription("You must be at least 18 to apply");

  await fillYou(page);
  await fillHome(page);
  await press(page, "Skip this step");
  await fillWork(page);
  const ssn = main(page).getByRole("textbox", { name: "Social Security number" });
  for (const typed of ["", "900-12-3456"]) {
    await ssn.fill(typed);
    await press(page, "Continue");
    await expect(invalid).toHaveCount(2);
    await field(page, /^Down payment/).focus();
    for (let i = 0; i < 4; i++) await page.keyboard.press("Tab");
    await expect(invalid).toHaveCount(2);
    await expect(alert).toHaveText("Please check the marked fields below.");
  }
});

test("Back and Edit keep what was entered", async ({ page }) => {
  await page.goto("/finance");
  await fillYou(page);
  await fillHome(page);
  await press(page, "Back");
  await expect(heading(page, "Your home")).toBeFocused();
  await expect(field(page, "City")).toHaveValue("Imaginaryville");
  await expect(main(page).getByRole("radio", { name: "2 to 5 years" })).toBeChecked();
  await press(page, "Back");
  await expect(field(page, /^Date of birth/)).toHaveValue("07/23/1984");
  await press(page, "Continue");
  await press(page, "Continue");
  await press(page, "Skip this step");
  await fillWork(page);
  await fillCredit(page);

  await press(page, "Edit Your work");
  await expect(heading(page, "Your work")).toBeFocused();
  await expect(field(page, /^Employer/)).toHaveValue("Fakecorp Widgets");
  await field(page, /^Monthly income/).fill("lots");
  await press(page, "Save and review");
  await expect(field(page, /^Monthly income/)).toBeFocused();
  await field(page, /^Monthly income/).fill("5000");
  await press(page, "Save and review");
  await expect(heading(page, "Review and send")).toBeFocused();
  await expect(main(page).getByText("$5,000", { exact: true })).toBeVisible();

  // Masked again, although it was shown before.
  await press(page, "Edit Credit check");
  const ssn = main(page).getByRole("textbox", { name: "Social Security number" });
  const mask = () => ssn.evaluate((input) => getComputedStyle(input).getPropertyValue("-webkit-text-security"));
  await expect(ssn).toHaveValue(SSN);
  expect(await mask()).toBe("disc");
  await press(page, "Show Social Security number");
  expect(await mask()).toBe("none");
  await press(page, "Save and review");
  await press(page, "Edit Credit check");
  expect(await mask()).toBe("disc");
  await expect(ssn).toHaveAttribute("inputmode", "numeric");
  await expect(ssn).toHaveAttribute("autocomplete", "off");
  await expect(ssn).toHaveAttribute("spellcheck", "false");
});

test("a double click sends one application", async ({ page }) => {
  let requests = 0;
  await fillAll(page);
  await page.route("**/finance", async (route) => {
    if (route.request().method() === "POST") {
      requests++;
      await new Promise((resolve) => setTimeout(resolve, 500));
    }
    await route.continue();
  });
  await field(page, "I have a car to trade in").check();
  await field(page, "Year").fill("2015");
  await field(page, "Make").fill("Subaru");
  await field(page, "Model").fill("Outbackish");
  await field(page, "Mileage").fill("98,765");
  await agree(page);
  await main(page).getByRole("button", { name: "Send application" }).dblclick();
  const sending = main(page).getByRole("button", { name: "Sending…" });
  await expect(sending).toHaveAttribute("aria-disabled", "true");
  for (const label of ["Year", "Make", "Model", "Mileage", "I have a car to trade in"]) await expect(field(page, label)).toBeDisabled();
  await expect(main(page).locator("#authorization")).toBeDisabled();
  await sending.click({ force: true });
  await expect(confirmation(page)).toBeVisible();
  expect(requests).toBe(1);
  expect(await prisma.lead.count()).toBe(1);
});

test("a lost answer keeps the form, and sending it again confirms the same application", async ({ page }) => {
  await fillAll(page);
  await agree(page);
  await page.route(
    "**/finance",
    async (route) => {
      await route.fetch();
      await route.abort();
    },
    { times: 1 },
  );
  await press(page, "Send application");
  await expect(main(page).getByRole("alert")).toContainText(`call us at ${PHONE}`);
  await expect(main(page).getByRole("alert").locator("[data-form-error]")).toBeFocused();
  await expect(main(page).locator("#authorization")).toBeEnabled();
  expect(await prisma.lead.count()).toBe(1);
  await press(page, "Send application");
  await expect(confirmation(page)).toBeVisible();
  expect(await prisma.lead.count()).toBe(1);
});

test("leaving with entries asks first, and nothing is there after coming back", async ({ page }) => {
  const asked: string[] = [];
  let answer = false;
  page.on("dialog", async (dialog) => {
    asked.push(dialog.type());
    await (answer ? dialog.accept() : dialog.dismiss());
  });
  await page.goto("/");
  await page.getByRole("banner").getByRole("link", { name: "Financing" }).click();
  await expect(heading(page, "About you")).toBeVisible();
  await page.getByRole("banner").getByRole("link", { name: "Visit" }).click(); // untouched: no question
  await expect(page).toHaveURL("/visit");
  expect(asked).toEqual([]);
  await page.goBack();

  await field(page, "First name").pressSequentially("Testy");
  await page.getByRole("banner").getByRole("link", { name: "Visit" }).click();
  await expect.poll(() => asked).toEqual(["confirm"]);
  await page.evaluate(() => history.back());
  await expect.poll(() => asked).toEqual(["confirm", "confirm"]);
  await page.evaluate(() => setTimeout(() => location.reload()));
  await expect.poll(() => asked).toEqual(["confirm", "confirm", "beforeunload"]);
  await expect(page).toHaveURL("/finance");
  await expect(field(page, "First name")).toHaveValue("Testy");

  answer = true;
  await page.evaluate(() => history.back());
  await expect(page).toHaveURL("/");
  await page.goForward();
  await expect(field(page, "First name")).toHaveValue("");
});

test.describe("leaving with everything filled in", () => {
  const visit = (page: Page) => page.getByRole("banner").getByRole("link", { name: "Visit" });
  /** Counts the questions, and answers them one after the other. Any further one is answered with yes. */
  function answerWith(page: Page, ...answers: boolean[]) {
    const asked: string[] = [];
    page.on("dialog", async (dialog) => {
      asked.push(dialog.type());
      await ((answers.shift() ?? true) ? dialog.accept() : dialog.dismiss());
    });
    return asked;
  }
  async function sendsAfterAll(page: Page) {
    await expect(page).toHaveURL("/finance");
    await expect(main(page).getByText("Testy McSample", { exact: true })).toBeVisible();
    const posts: string[] = [];
    page.on("request", (request) => request.method() === "POST" && posts.push(new URL(request.url()).pathname));
    await agree(page);
    await press(page, "Send application");
    await expect(confirmation(page)).toBeVisible();
    expect(posts).toEqual(["/finance"]);
    expect(await prisma.creditApp.count()).toBe(1);
  }
  const ways = {
    "a link": (page: Page) => visit(page).click(),
    // In the page and not with goBack(), which waits for a page that may not come.
    "the Back button": (page: Page) => page.evaluate(() => setTimeout(() => history.back())),
  };

  for (const [name, leave] of Object.entries(ways)) {
    const target = name === "a link" ? "/visit" : "/faq";

    test(`${name}: one question, and with yes the page opens`, async ({ page }) => {
      const asked = answerWith(page);
      await page.goto("/faq");
      await fillAll(page);
      await leave(page);
      await expect(page).toHaveURL(target);
      await expect(page.getByRole("heading", { level: 1 })).not.toHaveText("Apply for financing");
      expect(asked).toEqual(["confirm"]);
    });

    test(`${name}: with no everything stays, and the application can be sent`, async ({ page }) => {
      const asked = answerWith(page, false, false);
      await page.goto("/faq");
      await fillAll(page);
      await leave(page);
      await expect.poll(() => asked).toEqual(["confirm"]);
      await leave(page); // asks again
      await expect.poll(() => asked).toEqual(["confirm", "confirm"]);
      await sendsAfterAll(page);
    });
  }

  test("yes, but the next page never comes: the application can be sent, and the link still works", async ({ page }) => {
    const asked = answerWith(page);
    await fillAll(page);
    let tries = 0;
    // The browser stays where it is after such an answer, as after its Stop button.
    await page.route("**/visit", (route) => (tries++, route.fulfill({ status: 204 })));
    for (const count of [1, 2]) {
      await visit(page).click();
      await expect.poll(() => tries).toBe(count);
      expect(asked).toEqual(Array(count).fill("confirm"));
    }
    // The browser's own question is back for what isn't a link.
    await page.evaluate(() => setTimeout(() => location.reload()));
    await expect.poll(() => asked).toEqual(["confirm", "confirm", "beforeunload"]);
    await expect(field(page, "First name")).toHaveValue("");

    await fillAll(page);
    await visit(page).click();
    await expect.poll(() => tries).toBe(3);
    await sendsAfterAll(page);
    await page.unroute("**/visit");
    await visit(page).click();
    await expect(page).toHaveURL("/visit");
    expect(asked).toHaveLength(4);
  });

  test("a link pressed before anything was typed can't take the application along", async ({ page }) => {
    const asked = answerWith(page);
    await page.goto("/finance");
    let tries = 0;
    await page.route("**/visit", (route) => (tries++, route.fulfill({ status: 204 })));
    await visit(page).click();
    await expect.poll(() => tries).toBe(1);
    await fillAll(page, async () => {});
    expect(asked).toEqual([]);
    await sendsAfterAll(page);
  });

  test("a link in a new tab asks nothing", async ({ page, context }) => {
    const asked = answerWith(page);
    await fillAll(page);
    const opened = context.waitForEvent("page");
    await visit(page).click({ modifiers: ["ControlOrMeta"] });
    await expect(await opened).toHaveURL("/visit");
    expect(asked).toEqual([]);
    await sendsAfterAll(page);
  });
});

for (const [how, isLink] of [["a link", true], ["its address", false]] as const) {
  test(`opened by ${how}, after sending the first Back goes to the page before, without a question`, async ({ page }) => {
    let asked = 0;
    page.on("dialog", (dialog) => (asked++, dialog.accept()));
    await page.goto("/faq");
    await fillAll(page, isLink ? () => page.getByRole("banner").getByRole("link", { name: "Financing" }).click() : undefined);
    await agree(page);
    await press(page, "Send application");
    await expect(confirmation(page)).toBeVisible();
    await page.evaluate(() => history.back());
    await expect(page).toHaveURL("/faq");
    await expect(page.getByRole("heading", { level: 1 })).not.toHaveText("Apply for financing");
    expect(asked).toBe(0);
  });
}

test("after sending, a link leaves without a question", async ({ page }) => {
  let asked = 0;
  page.on("dialog", (dialog) => (asked++, dialog.accept()));
  await fillAll(page);
  await agree(page);
  await press(page, "Send application");
  await expect(confirmation(page)).toBeVisible();
  await page.getByRole("banner").getByRole("link", { name: "Visit" }).click();
  await expect(page).toHaveURL("/visit");
  expect(asked).toBe(0);
});

test("a page from the browser's memory starts over, also after sending", async ({ page }) => {
  // What the browser does when it brings the page back for the next person.
  const comeBack = () => page.evaluate(() => void window.dispatchEvent(new PageTransitionEvent("pageshow", { persisted: true })));
  await page.goto("/finance");
  await fillYou(page);
  await comeBack();
  await expect(heading(page, "About you")).toBeVisible();
  await expect(field(page, "First name")).toHaveValue("");

  await fillAll(page);
  await agree(page);
  await press(page, "Send application");
  await expect(confirmation(page)).toBeVisible();
  await comeBack();
  await expect(heading(page, "About you")).toBeVisible();
  expect(await page.content()).not.toMatch(/Testy|testy@/);
});

test.describe("what the page says about the details", () => {
  const NOTE = "Everything except your name, email address and phone number is encrypted before we save it, including the photo of your ID.";
  const steps = (page: Page) => main(page).getByText("Six short steps.");
  const policyLine = (page: Page) => main(page).getByRole("link", { name: "How we handle your details" });

  test("on a phone it is there in full on the first step, and then the form comes first", async ({ page }) => {
    await page.setViewportSize({ width: 375, height: 812 });
    await page.goto("/finance");
    await expect(main(page).getByText(NOTE)).toBeVisible();
    await expect(policyLine(page)).toBeHidden();
    await fillYou(page);
    await expect(heading(page, "Your home")).toBeInViewport();
    await expect(main(page).getByText(NOTE)).toBeHidden();
    await expect(steps(page)).toBeHidden();
    await expect(policyLine(page)).toBeVisible();
    await expect(policyLine(page)).toHaveAttribute("href", "/privacy");
    await expect(page.getByRole("heading", { level: 1, name: "Apply for financing" })).toBeAttached();
    expect((await main(page).locator("form").boundingBox())!.y).toBeLessThan(200);
    await press(page, "Back");
    await expect(heading(page, "About you")).toBeInViewport();
    await expect(main(page).getByText(NOTE)).toBeVisible();
  });

  test("on a wide screen it stays, and after sending nothing speaks of steps", async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto("/finance");
    await expect(steps(page)).toBeVisible();
    await fillAll(page);
    await expect(main(page).getByText(NOTE)).toBeVisible();
    await expect(steps(page)).toBeVisible();
    await expect(policyLine(page)).toBeHidden();
    await agree(page);
    await press(page, "Send application");
    await expect(confirmation(page)).toBeVisible();
    await expect(steps(page)).toBeHidden();
    await expect(main(page).getByText(NOTE)).toBeVisible();
  });
});

test("an application with its hidden field filled is held: saved encrypted, confirmed without an email", async ({ page }) => {
  await fillAll(page);
  await agree(page);
  await expect(page.locator('input[name="website"]')).toBeHidden();
  await page.locator('input[name="website"]').evaluate((input: HTMLInputElement) => void (input.value = "x"));
  await press(page, "Send application");
  await expect(main(page).getByText("Thanks, Testy. We received your application.")).toBeVisible();
  await expect(page.locator("div:focus")).toContainText(`For a quick answer, call us at ${PHONE}`);
  await expect(main(page)).not.toContainText(/confirmation|testy@example\.com/);
  await expect(main(page).getByText(PHONE).filter({ visible: true })).toHaveCount(1);
  const { app, details } = await stored();
  expect(app.lead).toMatchObject({ heldReason: "HIDDEN_FIELD", nextAttemptAt: null });
  expect(app.encrypted).not.toMatch(SECRETS);
  expect(details.ssn).toBe(SSN);
  expect(await hasEmails(app.lead.id)).toBe(false);
});

test("an application on a page that came back from the browser's memory is sent on", async ({ page }) => {
  await page.goto("/finance");
  await main(page).locator("form").waitFor();
  await comeBack(page);
  await fillAll(page, async () => {});
  await agree(page);
  await press(page, "Send application");
  await expect(confirmation(page)).toBeVisible();
  expect((await stored()).app.lead.heldReason).toBeNull();
});

test("the page is never stored, and every page has the security headers", async ({ request }) => {
  for (const url of ["/finance", "/", "/privacy", "/api/cron/purge-pii"]) {
    const headers = (await request.get(url)).headers();
    expect(headers, url).toMatchObject({
      "x-content-type-options": "nosniff",
      // The whole policy of /finance is checked in portal.spec.ts.
      "content-security-policy": url === "/finance" ? expect.stringMatching(/^default-src 'self'; .*frame-ancestors 'none'$/) : "frame-ancestors 'none'",
      "referrer-policy": "strict-origin-when-cross-origin",
      "strict-transport-security": "max-age=31536000",
    });
  }
  expect((await request.get("/finance")).headers()["cache-control"]).toContain("no-store");
  const soft = await request.get("/finance?_rsc=x", { headers: { RSC: "1" } });
  expect(soft.headers()["cache-control"]).toContain("no-store");
});

test("the page says nothing about decisions or terms, and keeps the dealer's private settings", async ({ page, request }) => {
  await fillAll(page);
  await expect(main(page)).not.toContainText(/approv|guarantee|instant|decision|\brates?\b|\bapr\b|%/i);
  expect(await (await request.get("/finance")).text()).not.toMatch(/TODO_FROM_OWNER|notifyEmails|leadEmail/);
});

test.describe("without JavaScript", () => {
  test.use({ javaScriptEnabled: false });

  test("there is the phone number and no form", async ({ page }) => {
    await page.goto("/finance");
    await expect(main(page).getByText("The online application needs JavaScript")).toBeVisible();
    await expect(main(page).getByRole("link", { name: `Call ${PHONE}` })).toBeVisible();
    await expect(main(page).getByText("The application is loading")).toBeHidden();
    await expect(main(page).locator("form, input, select")).toHaveCount(0);
  });
});
