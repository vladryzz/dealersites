import { readFile, rm } from "node:fs/promises";
import path from "node:path";
import { expect, test, type APIRequestContext, type Page } from "@playwright/test";
import { hashPassword } from "@/auth/password";
import { storeIdScan } from "@/credit/storage";
import { prisma } from "@/db/client";
import { leaks, scans, SPECIMEN_SSN } from "../tests/helpers/credit";
import { resetDb } from "../tests/helpers/db";
import { makeApplication, makeLead } from "../tests/helpers/leads";
import { currentCode, giveApp } from "../tests/helpers/authenticator";
import { event, signed } from "../tests/helpers/webhook";
import { collectErrors, emptyMailbox, ownerHadAnEmail, readNotice } from "./helpers";

// The same folder for ID scans as the app.
process.env.E2E_BUILD = "1";
process.env.ID_SCAN_STORAGE = "file";

const APP = "http://app.localhost:3100";
const SITE = "http://aamotorpdx.localhost:3100";
const PASSWORD = "quiet-harbor-52";
const DEALER = "pat@example.com";
const OWNER = "sam@example.com";
const SCANS = path.join(import.meta.dirname, "../.id-scans-e2e");
/** One white pixel. */
const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+ip1sAAAAASUVORK5CYII=", "base64");

const serverLog = () => readFile(path.join(import.meta.dirname, "../.next-e2e/server.log"), "utf8");
const button = (page: Page, name: string) => page.getByRole("button", { name, exact: true });
const view = (page: Page) => button(page, "View credit application");

async function fillLogin(page: Page, email = DEALER, password = PASSWORD) {
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Password").fill(password);
  await button(page, "Sign in").click();
}
/** The second step, with the app that beforeEach gave them. Each time with a code that counts as new. */
async function fillCode(page: Page, email = DEALER) {
  await expect(page.getByRole("heading", { name: "Enter your code" })).toBeVisible();
  await giveApp(await prisma.user.findUniqueOrThrow({ where: { email } }));
  await page.getByLabel("Six-digit code").fill(currentCode());
  await button(page, "Sign in").click();
}
async function signIn(page: Page, email = DEALER) {
  await page.goto(`${APP}/login`);
  await fillLogin(page, email);
  await fillCode(page, email);
  await expect(page).toHaveURL(email === OWNER ? `${APP}/admin` : `${APP}/portal`);
}
async function addScan(app: { id: string }, bytes: Buffer, type: Parameters<typeof storeIdScan>[3]) {
  const key = `id-scans/aamotorpdx/${app.id}`;
  await storeIdScan(key, { dealerSlug: "aamotorpdx", creditAppId: app.id }, bytes, type);
  await prisma.creditApp.update({ where: { id: app.id }, data: { idScanKey: key } });
}

test.beforeEach(async () => {
  await resetDb();
  const passwordHash = await hashPassword(PASSWORD);
  await giveApp(await prisma.user.create({ data: { email: DEALER, passwordHash, role: "DEALER", dealerSlug: "aamotorpdx" } }));
  await giveApp(await prisma.user.create({ data: { email: OWNER, passwordHash, role: "OWNER" } }));
});
test.afterEach(() => rm(SCANS, { recursive: true, force: true }));
test.afterAll(() => prisma.$disconnect());

test("dealer logs in and sees their lead with reply time", async ({ page }) => {
  const errors = collectErrors(page);
  const lead = await makeLead({ firstName: "Marisol", lastName: "Trentham", phone: "503-555-0147", message: "Is it still there?", replySubject: "About your message", replyText: "Hi Marisol," });
  await makeLead({ dealerSlug: "other", firstName: "Somebody", lastName: "Else" });

  // The link in the alert email: first the login, then the lead.
  await page.goto(`${APP}/portal/leads/${lead.id}`);
  await expect(page).toHaveURL(`${APP}/login?next=%2Fportal%2Fleads%2F${lead.id}`);
  await fillLogin(page, DEALER, "not-the-password");
  await expect(page.getByRole("alert").getByText("That email and password don't match.")).toBeVisible();
  await expect(page.getByLabel("Email")).toHaveValue(DEALER);
  await fillLogin(page, " PAT@example.com");
  await fillCode(page);
  await expect(page).toHaveURL(`${APP}/portal/leads/${lead.id}`);
  await expect(page.getByRole("heading", { level: 1, name: "Marisol Trentham" })).toBeVisible();
  await expect(page.getByRole("link", { name: "Call 503-555-0147" })).toHaveAttribute("href", "tel:+15035550147");
  await expect(page.getByRole("link", { name: "Email Marisol" })).toHaveAttribute("href", "mailto:testy@example.com");
  await expect(page.getByText("testy@example.com")).toBeVisible();
  await expect(page.getByText("Is it still there?")).toBeVisible();
  await expect(page.getByText("Hi Marisol,")).toBeVisible();

  await page.getByRole("main").getByRole("link", { name: "Leads" }).click();
  const row = page.getByRole("row", { name: /Marisol Trentham/ });
  await expect(row).toContainText("9 s");
  await expect(page.getByText("Somebody Else")).toHaveCount(0);
  await row.click();
  await expect(page).toHaveURL(`${APP}/portal/leads/${lead.id}`);
  expect(errors).toEqual([]);
});

test("an application opens only with its button, and none of it stays anywhere", async ({ page }) => {
  const errors = collectErrors(page);
  const { lead, creditApp } = await makeApplication();
  await addScan(creditApp, PNG, "image/png");
  const urls: string[] = [];
  page.on("request", (request) => urls.push(request.url()));
  await signIn(page);

  const response = await page.goto(`${APP}/portal/leads/${lead.id}`);
  expect(leaks(await response!.text())).toEqual([]);
  expect(response!.headers()["cache-control"]).toContain("no-store");
  expect(response!.headers()["x-robots-tag"]).toBe("noindex");
  await page.reload();
  await expect(view(page)).toBeVisible();
  expect(await prisma.creditAppAccess.count()).toBe(0);

  const answer = page.waitForResponse((r) => r.request().method() === "POST");
  await view(page).click();
  await expect(page.getByText("07/23/1984")).toBeVisible();
  expect((await answer).headers()["cache-control"]).toContain("no-store");
  await expect(page.getByText("•••-••-9999")).toBeVisible();
  // Not even in what the browser was sent: only the last four digits are there until somebody asks for the rest.
  expect(await (await answer).text()).not.toContain(SPECIMEN_SSN);
  expect(await page.content()).not.toContain(SPECIMEN_SSN);
  await button(page, "Show Social Security number").click();
  await expect(page.getByText(SPECIMEN_SSN)).toBeVisible();
  await button(page, "Hide Social Security number").click();
  expect(await page.content()).not.toContain(SPECIMEN_SSN);
  await button(page, "Show Social Security number").click();
  await expect(page.getByText(SPECIMEN_SSN)).toBeVisible();
  for (const text of ["ZQ4471902", "742 Zephyrquarry Ln, Imaginaryville, OR 97299", "$43,217 before taxes", "2015 Subaru Outbackish"]) {
    await expect(page.getByText(text, { exact: true })).toBeVisible();
  }

  const scan = page.waitForResponse(/id-scan$/);
  await button(page, "View ID scan").click();
  await expect(page.getByAltText("ID scan")).toBeVisible();
  expect((await scan).headers()).toMatchObject({
    "content-type": "image/png",
    "content-disposition": 'inline; filename="id-scan.png"',
    "x-content-type-options": "nosniff",
    "cache-control": "private, no-store",
    "content-security-policy": "default-src 'none'; frame-ancestors 'none'; sandbox",
  });
  expect((await prisma.creditAppAccess.findMany({ orderBy: { at: "asc" } })).map(({ part }) => part)).toEqual(["DETAILS", "SSN", "SSN", "ID_SCAN"]);

  expect(leaks(urls.join("\n"))).toEqual([]);
  expect(await page.title()).toBe("Lead | Dealer portal");
  expect(await page.evaluate(() => [localStorage.length, sessionStorage.length, document.cookie])).toEqual([0, 0, ""]);
  expect(leaks(await page.evaluate(() => JSON.stringify(history.state)))).toEqual([]);

  await button(page, "Close application").click();
  await expect(page.getByAltText("ID scan")).toHaveCount(0);
  expect(leaks(await page.content())).toEqual([]);

  // What a browser keeps for "Back" is taken after this event.
  await view(page).click();
  await expect(page.getByText("07/23/1984")).toBeVisible();
  await page.evaluate(() => window.dispatchEvent(new PageTransitionEvent("pagehide", { persisted: true })));
  expect(leaks(await page.content())).toEqual([]);
  await page.reload();
  await expect(page.getByText("Opened by")).toBeVisible();
  await expect(page.getByText(/^Social Security number, today, /)).toHaveCount(2);
  const log = await serverLog();
  expect(log).toContain("Ready in"); // or the next line would prove nothing
  expect(leaks(log)).toEqual([]);
  expect(errors).toEqual([]);
});

test("after logging out, Back shows the login, and other tabs lose the details too", async ({ page, context }) => {
  const { lead } = await makeApplication();
  await signIn(page);
  await page.goto(`${APP}/portal/leads/${lead.id}`);
  await view(page).click();
  await expect(page.getByText("07/23/1984")).toBeVisible();

  const second = await context.newPage();
  await second.goto(`${APP}/portal/leads/${lead.id}`);
  await view(second).click();
  await expect(second.getByText("07/23/1984")).toBeVisible();

  await button(page, "Log out").click();
  await expect(page).toHaveURL(`${APP}/login`);
  expect((await context.cookies()).map(({ name }) => name)).toEqual(["__Host-browser"]);
  await expect(second).toHaveURL(/\/login\?next=/);
  expect(leaks(await second.content())).toEqual([]);
  await page.goBack();
  await expect(page).toHaveURL(/\/login\?next=/);
  await expect(page.getByText(lead.email)).toHaveCount(0);
});

test("coming back with Back keeps the application closed", async ({ page }) => {
  const { lead } = await makeApplication();
  await signIn(page);
  await page.goto(`${APP}/portal/leads/${lead.id}`);
  await view(page).click();
  await expect(page.getByText("07/23/1984")).toBeVisible();
  for (const leave of [() => page.getByRole("main").getByRole("link", { name: "Leads" }).click(), () => page.goto(`${APP}/portal`)]) {
    await leave();
    await expect(page).toHaveURL(`${APP}/portal`);
    await page.goBack();
    await expect(view(page)).toBeVisible();
    expect(leaks(await page.content())).toEqual([]);
  }
  expect(await prisma.creditAppAccess.count()).toBe(1);
});

test("the request behind the button opens nothing for anybody else, wherever it is sent", async ({ page, playwright }) => {
  const { lead, creditApp } = await makeApplication();
  await addScan(creditApp, PNG, "image/png");
  await signIn(page);
  await page.goto(`${APP}/portal/leads/${lead.id}`);
  const sent = page.waitForRequest((request) => request.method() === "POST");
  await view(page).click();
  const request = await sent;
  const headers = { "next-action": request.headers()["next-action"], "content-type": request.headers()["content-type"], accept: "text/x-component" };
  expect(headers["next-action"]).toBeTruthy();
  await expect(page.getByText("07/23/1984")).toBeVisible();

  const stranger = await playwright.request.newContext();
  const post = (base: string, at: string, cookie?: string) =>
    stranger.post(base + at, { data: request.postData()!, headers: { ...headers, origin: base, ...(cookie && { cookie }) }, maxRedirects: 0 });
  const session = (await page.context().cookies()).find(({ name }) => name === "__Host-session")!;
  const cookie = `${session.name}=${session.value}`;
  // The same request with the dealer's cookie does open it, so what follows isn't refused for being malformed.
  expect(leaks(await (await post(APP, `/portal/leads/${lead.id}`, cookie)).text())).not.toEqual([]);
  expect(await prisma.creditAppAccess.count()).toBe(2);

  for (const at of ["/login", `/portal/leads/${lead.id}`]) expect(leaks(await (await post(APP, at)).text()), at).toEqual([]);
  for (const at of ["/", "/finance", `/portal/leads/${lead.id}`]) expect(leaks(await (await post(SITE, at, cookie)).text()), at).toEqual([]);
  expect((await stranger.post(`${SITE}/portal/leads/${lead.id}/id-scan`, { headers: { origin: SITE, cookie } })).status()).toBe(404);
  expect((await stranger.post(`${APP}/portal/leads/${lead.id}/id-scan`, { headers: { origin: APP } })).status()).toBe(401);
  expect((await stranger.get(`${APP}/portal/leads/${lead.id}/id-scan`)).status()).toBe(405);
  expect(await prisma.creditAppAccess.count()).toBe(2);

  await button(page, "Log out").click();
  await expect(page).toHaveURL(`${APP}/login`);
  expect(leaks(await (await post(APP, `/portal/leads/${lead.id}`, cookie)).text())).toEqual([]); // a copy made before
  expect(await prisma.creditAppAccess.count()).toBe(2);
  await stranger.dispose();
});

test("a PDF is downloaded only after a warning, and under a neutral name", async ({ page }) => {
  const { lead, creditApp } = await makeApplication();
  await addScan(creditApp, Buffer.from(await scans.pdf().arrayBuffer()), "application/pdf");
  await signIn(page);
  await page.goto(`${APP}/portal/leads/${lead.id}`);
  const downloads: string[] = [];
  page.on("download", (file) => downloads.push(file.suggestedFilename()));
  await button(page, "View ID scan").click();
  await expect(page.getByRole("heading", { name: "This is a file from a stranger" })).toBeFocused();
  await button(page, "Don't download").click();
  await expect(page.getByText("This is a file from a stranger")).toHaveCount(0);
  await button(page, "View ID scan").click();
  await expect(button(page, "Download it anyway")).toBeVisible();
  expect(downloads).toEqual([]);
  const download = page.waitForEvent("download");
  await button(page, "Download it anyway").click();
  expect((await download).suggestedFilename()).toBe("id-scan.pdf");
  await expect(page.getByRole("status")).toContainText("The ID scan was downloaded");
});

test("an open application closes after 10 minutes without activity, and opening it again is recorded", async ({ page }) => {
  const { lead, creditApp } = await makeApplication();
  await addScan(creditApp, PNG, "image/png");
  await page.clock.install();
  await signIn(page);
  await page.goto(`${APP}/portal/leads/${lead.id}`);
  await view(page).click();
  await button(page, "View ID scan").click();
  await expect(page.getByText("07/23/1984")).toBeVisible();
  await expect(page.getByAltText("ID scan")).toBeVisible();
  await page.clock.fastForward("09:30");
  await page.mouse.move(200, 300); // somebody is there
  await page.clock.fastForward("09:30");
  await expect(page.getByText("07/23/1984")).toBeVisible();
  await page.clock.fastForward("00:45");
  await expect(page.getByText("Closed after 10 minutes without activity.")).toBeVisible();
  await expect(page.getByAltText("ID scan")).toHaveCount(0);
  expect(leaks(await page.content())).toEqual([]);

  expect(await prisma.creditAppAccess.count()).toBe(2);
  await view(page).click();
  await expect(page.getByText("07/23/1984")).toBeVisible();
  await expect(page.getByText("Closed after 10 minutes")).toHaveCount(0);
  expect(await prisma.creditAppAccess.count()).toBe(3);
  // A computer that slept: the first movement afterwards must not count as activity.
  await page.clock.pauseAt(Date.now() + 60 * 60_000);
  await page.mouse.move(250, 350);
  await expect(page.getByText("Closed after 10 minutes without activity.")).toBeVisible();
  expect(leaks(await page.content())).toEqual([]);
});

test("a scan that is still loading when the application is left or closed never arrives", async ({ page }) => {
  const { lead, creditApp } = await makeApplication();
  await addScan(creditApp, Buffer.from(await scans.pdf().arrayBuffer()), "application/pdf");
  await page.addInitScript(() => {
    const create = URL.createObjectURL;
    Object.assign(window, { made: 0 });
    URL.createObjectURL = (blob) => ((window as unknown as { made: number }).made++, create(blob as Blob));
  });
  let release = () => {};
  await page.route(/id-scan$/, async (route) => {
    await new Promise<void>((resolve) => (release = resolve));
    await route.continue().catch(() => {});
  });
  const downloads: string[] = [];
  page.on("download", (download) => downloads.push(download.suggestedFilename()));
  await signIn(page);
  const leaving = {
    "the page is left": () => page.getByRole("main").getByRole("link", { name: "Leads" }).click(),
    "the page is hidden": () => page.evaluate(() => void window.dispatchEvent(new PageTransitionEvent("pagehide", { persisted: true }))),
    "it is closed": () => button(page, "Close application").click(),
  };
  for (const [how, leave] of Object.entries(leaving)) {
    await page.goto(`${APP}/portal/leads/${lead.id}`);
    await view(page).click();
    await expect(page.getByText("07/23/1984")).toBeVisible();
    const asked = page.waitForRequest(/id-scan$/);
    await button(page, "View ID scan").click();
    await asked;
    await leave();
    release();
    await page.waitForTimeout(700);
    expect(await page.evaluate(() => (window as unknown as { made: number }).made), how).toBe(0);
    expect(downloads, how).toEqual([]);
  }
});

test("each way an application can't be opened has its own words", async ({ page }) => {
  const purged = await makeApplication({ app: { encrypted: "", purgedAt: new Date() } });
  const waiting = await makeApplication({ app: { encrypted: "", idScanKey: "id-scans/aamotorpdx/waiting" } });
  const changed = await makeApplication({ app: { encrypted: Buffer.alloc(60).toString("base64"), idScanKey: "id-scans/aamotorpdx/not-there" } });
  await signIn(page);
  for (const { lead } of [purged, waiting]) {
    await page.goto(`${APP}/portal/leads/${lead.id}`);
    await expect(page.getByText("The details were deleted, as they are for every application after 90 days.")).toBeVisible();
    await expect(page.getByText("The ID scan is still being deleted")).toHaveCount(lead === waiting.lead ? 1 : 0);
    await expect(view(page)).toHaveCount(0);
    await expect(button(page, "View ID scan")).toHaveCount(0);
  }
  const expired = await makeApplication({ app: { purgeAfter: new Date(Date.now() - 1000) } });
  await page.goto(`${APP}/portal/leads/${expired.lead.id}`);
  await expect(page.getByText("This one can't be opened any more and is being deleted.")).toBeVisible();
  await expect(view(page)).toHaveCount(0);
  await page.goto(`${APP}/portal/leads/${changed.lead.id}`);
  await view(page).click();
  await expect(page.getByRole("alert").getByText("This can't be decrypted")).toBeVisible();
  await button(page, "View ID scan").click();
  await expect(page.getByRole("alert").getByText("The ID scan can't be loaded right now.")).toBeVisible();
});

test("public pages don't exist on the platform host, nor private ones on a dealer's site", async ({ page, request }) => {
  const { lead } = await makeApplication();
  for (const at of ["/finance", "/sell", "/robots.txt", "/sitemap.xml", "/about"]) expect((await request.get(APP + at)).status(), at).toBe(404);
  await signIn(page);
  for (const at of ["/login", "/portal", "/%70ortal", `/portal/leads/${lead.id}`, "/admin"]) expect((await request.get(SITE + at)).status(), at).toBe(404);
  expect((await request.get("http://unknown.localhost:3100/portal")).status()).toBe(404);

  // In the dealer's own browser.
  expect((await page.goto(`${APP}/admin`))!.status()).toBe(404);
  expect((await page.goto(`${APP}/portal/leads/c000000000000000000000000`))!.status()).toBe(404);
  await expect(page.getByRole("link", { name: "See your leads" })).toHaveAttribute("href", "/portal");
  await page.goto(APP);
  await expect(page).toHaveURL(`${APP}/portal`);
  await page.context().clearCookies();
  expect((await page.goto(`${APP}/portal/nothing/here`))!.status()).toBe(404);
  await expect(page.getByRole("link", { name: "Sign in" })).toHaveAttribute("href", "/login");
});

test("the owner sees what needs attention, and every lead", async ({ page }) => {
  await makeLead({ adfStatus: "FAILED" });
  await makeLead({ replyStatus: "FAILED", replySentAt: null, firstName: "Waiting", lastName: "Shopper", adfStatus: "FAILED", replyFailedAt: new Date(), adfFailedAt: new Date() });
  await signIn(page, OWNER);
  await expect(page.getByRole("heading", { level: 1, name: "1 dealer needs attention" })).toBeVisible();
  const row = page.getByRole("row", { name: /A&A MOTOR PDX/ });
  await expect(row).toContainText("50%");
  await expect(row).toContainText("Never ran");
  await row.click();
  await expect(page.getByText("No import has run yet.")).toBeVisible();
  await page.getByRole("link", { name: "Waiting Shopper" }).click();
  await expect(page.getByText("The shopper got no reply from us. Please email or call them yourself.")).toBeVisible();
});

/** What Resend sends when an email came back. */
async function reportBounce(request: APIRequestContext, emailId: string, host = APP, secret?: string) {
  const sent = signed(event("email.bounced", emailId), { secret });
  const headers = Object.fromEntries([...sent.headers].filter(([name]) => name.startsWith("svix-")));
  return (await request.post(`${host}/api/webhooks/resend`, { data: await sent.text(), headers })).status();
}

test("a bounced reply shows on the lead and in the list, and the dealer gets an email", async ({ page, request }) => {
  await emptyMailbox();
  const lead = await makeLead({ firstName: "Marisol", lastName: "Trentham", phone: "503-555-0147", replyEmailId: "r-1", replySubject: "About your message", replyText: "Hi Marisol," });
  const { lead: financing } = await makeApplication({ lead: { adfEmailId: "d-1" } });
  expect(await reportBounce(request, "r-1", APP, "whsec_bm90IHRoZSByaWdodCBzZWNyZXQ=")).toBe(401);
  expect(await reportBounce(request, "r-1", SITE)).toBe(404);
  expect(await prisma.lead.count({ where: { replyProblem: null } })).toBe(2);
  expect(await reportBounce(request, "r-1")).toBe(200);
  const notice = await readNotice("REPLY_PROBLEM");
  expect(notice).toContain("To: dealer@example.com\nSubject: Our reply didn't reach a shopper");
  expect(notice).toContain(`https://app.platform.example.com/portal/leads/${lead.id}`);
  expect(notice).not.toMatch(/Marisol|Trentham|testy|0147/i);
  expect(await reportBounce(request, "d-1")).toBe(200);
  expect(await readNotice("ADF_PROBLEM")).toContain(`/portal/leads/${financing.id}`);

  await signIn(page);
  for (const width of [1440, 375]) {
    await page.setViewportSize({ width, height: 812 });
    await expect(page.getByRole("row", { name: /Marisol Trentham/ }).getByText("Didn't arrive")).toBeVisible();
  }
  await page.getByRole("row", { name: /Marisol Trentham/ }).click();
  await expect(page.getByText("Please call them instead.")).toBeInViewport();
  await expect(page.getByRole("heading", { name: "The reply that didn't arrive" })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(375);
});

test("the health address and the owner's page say when the retry job is dead, and the owner gets one email", async ({ page, request }) => {
  await emptyMailbox();
  await ownerHadAnEmail();
  const health = async (host = APP) => (await request.get(`${host}/api/health`)).status();
  const job = () => request.get(`${APP}/api/cron/retry-leads`, { headers: { authorization: "Bearer e2e-cron-secret" } });
  await prisma.jobRun.createMany({ data: ["import-inventory", "purge-pii"].map((name) => ({ name, lastSuccessAt: new Date() })) });
  await prisma.importRun.create({ data: { dealerSlug: "aamotorpdx", ok: true, rows: 1, added: 0, updated: 0, sold: 0 } });
  await prisma.jobRun.create({ data: { name: "retry-leads", lastSuccessAt: new Date(Date.now() - 20 * 60_000) } });
  // An answer may be 5 seconds old.
  await expect.poll(health, { timeout: 15_000 }).toBe(503);
  for (const host of [SITE, "http://unknown.localhost:3100"]) expect(await health(host)).toBe(404);
  await signIn(page, OWNER);
  await expect(page.getByRole("heading", { level: 1, name: "1 thing needs attention" })).toBeVisible();
  await expect(page.getByText("The job that sends unfinished emails has stopped.")).toBeVisible();
  for (const width of [1440, 1024, 375]) {
    await page.setViewportSize({ width, height: 900 });
    expect(await page.evaluate(() => document.documentElement.scrollWidth), String(width)).toBe(width);
  }

  expect((await job()).status()).toBe(200);
  await expect.poll(health, { timeout: 15_000 }).toBe(200);
  await page.reload();
  await expect(page.getByRole("heading", { level: 1, name: "All dealers are running fine" })).toBeVisible();

  await makeLead({ adfProblem: "BOUNCED", adfFailedAt: new Date() });
  await job();
  await job();
  const alert = await readNotice("OWNER");
  expect(alert).toContain("To: owner@example.com\nSubject: A&A MOTOR PDX: a lead didn't reach DealerCenter");
  expect(alert).toContain("https://app.platform.example.com/admin");
});

const HELD = { heldReason: "HIDDEN_FIELD", replyStatus: "PENDING", replySentAt: null, adfStatus: "PENDING", dealerAlertStatus: "PENDING" } as const;

test("a held lead is marked in the list, says why and what to do, and its application opens", async ({ page }) => {
  await makeLead();
  await makeApplication({ lead: { ...HELD, firstName: "Marisol", lastName: "Trentham" } });
  await signIn(page);
  for (const width of [1440, 375]) {
    await page.setViewportSize({ width, height: 812 });
    await expect(page.getByRole("row", { name: /Marisol Trentham/ }).getByText("Held", { exact: true })).toBeVisible();
    await expect(page.getByText("Held", { exact: true })).toHaveCount(1);
  }
  await page.getByRole("row", { name: /Marisol Trentham/ }).click();
  const notice = page.getByRole("region", { name: "Held" });
  await expect(notice).toContainText("A part of the form that people can't see was filled in.");
  await expect(notice).toContainText("contact the shopper yourself and enter the lead in DealerCenter");
  await expect(page.getByText("What happened")).toHaveCount(0);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(375);
  await view(page).click();
  await expect(page.getByText("07/23/1984")).toBeVisible();
});

test("the owner sees how many leads are held", async ({ page }) => {
  await makeLead();
  await makeLead(HELD);
  await makeLead({ ...HELD, createdAt: new Date(Date.now() - 3 * 24 * 60 * 60 * 1000) });
  await prisma.importRun.create({ data: { dealerSlug: "aamotorpdx", ok: true, rows: 1, added: 0, updated: 0, sold: 0 } });
  await signIn(page, OWNER);
  await expect(page.getByRole("heading", { level: 1, name: "1 dealer needs attention" })).toBeVisible();
  const row = page.getByRole("row", { name: /A&A MOTOR PDX/ });
  await expect(row).toContainText("2, 1 in last 24 h");
  await expect(row).toContainText("100%");
});

test("the list fits a phone, with the failed steps in view", async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 812 });
  await makeLead({ firstName: "Maximiliana-Alexandria", lastName: "Featherstonehaugh-Cholmondeley", adfStatus: "FAILED" });
  await makeLead({ type: "TRADE", tradeInfo: { year: 2015, make: "Subaru", model: "Outback 3.6R Limited with everything", mileage: 98765 } });
  await signIn(page);
  await expect(page.getByText("Not sent")).toBeInViewport();
  for (const at of ["/portal", `/portal/leads/${(await prisma.lead.findFirstOrThrow()).id}`]) {
    await page.goto(APP + at);
    expect(await page.evaluate(() => document.documentElement.scrollWidth), at).toBe(375);
  }
});

test("on a desktop every row of the list has one height, whatever happened to the lead", async ({ page }) => {
  const car = { vin: "TESTVIN0000000001", stockNumber: "S1", year: 2020, make: "Chevrolet", model: "Silverado 1500", trim: "LT Crew Cab", price: 1, mileage: 1, bodyType: "TRUCK" } as const;
  const { id: vehicleId } = await prisma.vehicle.create({ data: { dealerSlug: "aamotorpdx", ...car } });
  const unclear = { replyStatus: "FAILED", replySentAt: null, replyUnclear: true, adfStatus: "FAILED", adfUnclear: true, dealerAlertStatus: "FAILED", alertUnclear: true } as const;
  const yesterday = new Date(Date.now() - 24 * 60 * 60 * 1000);
  await makeLead();
  await makeLead({ type: "VEHICLE", vehicleId, firstName: "Christopher", lastName: "Montgomery", createdAt: yesterday, ...unclear });
  await makeLead({ type: "VEHICLE", vehicleId, firstName: "Marisol", lastName: "Trentham", createdAt: yesterday, adfStatus: "FAILED" });
  await makeLead({ type: "VEHICLE", vehicleId, createdAt: yesterday, replyProblem: "BOUNCED", adfProblem: "BOUNCED", alertProblem: "COMPLAINED" });
  await makeLead({ type: "VEHICLE", vehicleId, createdAt: yesterday, replyProblem: "COMPLAINED", adfProblem: "COMPLAINED", alertProblem: "BOUNCED" });
  await signIn(page);
  await expect(page.getByText("Check this", { exact: true })).toHaveCount(3);
  for (const width of [1440, 1280]) {
    await page.setViewportSize({ width, height: 900 });
    const heights = await page.locator("tbody tr").evaluateAll((rows) => rows.map((row) => Math.round(row.getBoundingClientRect().height)));
    expect(new Set(heights).size, `${width}: ${heights}`).toBe(1);
    expect(heights[0]).toBeLessThan(60);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width);
  }
});

/** What a browser reports when a page breaks its own policy shows up as a console error. */
test("the pages with applications have a strict policy, and nothing they do breaks it", async ({ page, request }) => {
  const errors = collectErrors(page);
  const policyOf = async (url: string) => (await request.get(url)).headers()["content-security-policy"];
  for (const url of [`${APP}/login`, `${APP}/login/code`, `${SITE}/finance`]) {
    const policy = await policyOf(url);
    for (const part of [/script-src 'self' 'nonce-[\w+/=]{48}' 'strict-dynamic'(;|$)/, /connect-src 'self'/, /form-action 'self'/, /base-uri 'none'/, /object-src 'none'/, /frame-ancestors 'none'/]) {
      expect(policy, url).toMatch(part);
    }
    expect(await policyOf(url), "a new nonce each time").not.toBe(policy);
  }
  expect(await policyOf(`${SITE}/`)).toBe("frame-ancestors 'none'");

  await signIn(page);
  // A script that got into the page all the same doesn't run, and nothing can be sent elsewhere.
  const blocked = await page.evaluate(async () => {
    const injected = document.createElement("div");
    injected.innerHTML = '<img src="/nothing" onerror="window.ran = 1">';
    document.body.append(injected);
    const script = document.createElement("script");
    script.textContent = "window.ran = 1";
    document.body.append(script);
    const sent = await fetch("https://elsewhere.example/").then(() => true, () => false);
    await new Promise((resolve) => setTimeout(resolve, 300));
    return { ran: "ran" in window, sent };
  });
  expect(blocked.sent).toBe(false);
  expect(errors.filter((error) => /Content Security Policy/.test(error)).length).toBeGreaterThan(0);
  errors.length = 0;

  const { lead } = await makeApplication();
  await page.goto(`${APP}/portal/leads/${lead.id}`);
  await view(page).click();
  await expect(page.getByText("07/23/1984")).toBeVisible();
  await page.getByRole("main").getByRole("link", { name: "Leads" }).click();
  await expect(page.getByRole("heading", { name: "Leads" })).toBeVisible();
  expect(errors).toEqual([]);
});

test("a link to the credit application loads it as a page of its own, so its policy holds", async ({ page }) => {
  const errors = collectErrors(page);
  await page.goto(`${SITE}/about`);
  await page.evaluate(() => Object.assign(window, { isOldPage: true }));
  await page.getByRole("link", { name: /financ/i }).first().click();
  await expect(page.getByRole("heading", { level: 1, name: "Apply for financing" })).toBeVisible();
  expect(await page.evaluate(() => "isOldPage" in window)).toBe(false);
  await expect(page.getByLabel("First name")).toBeVisible();
  expect(errors).toEqual([]);
});

test("from the credit application to the cars: their photos come from another host and still load", async ({ page }) => {
  const errors = collectErrors(page);
  await prisma.vehicle.create({
    data: {
      dealerSlug: "aamotorpdx", vin: "TESTVIN0000000001", stockNumber: "S1", year: 2020, make: "Honda", model: "Civic",
      price: 10000, mileage: 50000, bodyType: "CAR", photos: ["https://photos.example/civic.png"],
    },
  });
  await page.route("https://photos.example/**", (route) => route.fulfill({ contentType: "image/png", body: PNG }));
  await page.goto(`${SITE}/finance`);
  await expect(page.getByLabel("First name")).toBeVisible();
  // The form's own page may not load from there.
  expect(await page.evaluate(() => new Promise((done) => {
    const photo = new Image();
    photo.onload = () => done("loaded");
    photo.onerror = () => done("blocked");
    photo.src = "https://photos.example/civic.png";
  }))).toBe("blocked");
  expect(errors.splice(0).join()).toContain("Content Security Policy");
  // What the form itself asks for isn't taken for a visit to another page.
  expect(await page.evaluate(() => fetch("/api/form-token").then((response) => response.text()))).toMatch(/^[0-9a-z]+\.[\w-]{43}$/);
  await page.evaluate(() => Object.assign(window, { isOldPage: true }));
  await page.getByRole("link", { name: "Cars", exact: true }).first().click();
  const photo = page.locator('img[src="https://photos.example/civic.png"]').first();
  await expect(photo).toBeVisible();
  expect(await photo.evaluate((image: HTMLImageElement) => image.naturalWidth)).toBe(1);
  expect(await page.evaluate(() => "isOldPage" in window)).toBe(false);
  expect(errors).toEqual([]);
});

test("a new login sets up an app first, and gets recovery codes that work once", async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 812 });
  await prisma.user.updateMany({ data: { totpSecret: null, totpSetUpAt: null } });
  await page.goto(`${APP}/login`);
  await fillLogin(page);
  await expect(page.getByRole("heading", { name: "Set up your second step" })).toBeVisible();
  await expect(page.getByRole("img", { name: "QR code for your authenticator app" })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(375);
  // Nothing else opens meanwhile.
  await page.goto(`${APP}/portal`);
  await expect(page).toHaveURL(/\/login\?next=/);
  await page.goto(`${APP}/login/setup?next=/portal`);

  const secret = (await page.getByText(/^(?:[A-Z2-7]{4} ){7}[A-Z2-7]{4}$/).textContent())!.replaceAll(" ", "");
  await page.getByLabel("Six-digit code").fill("000000");
  await button(page, "Continue").click();
  await expect(page.getByRole("alert").getByText("That code isn't right.")).toBeVisible();
  await page.getByLabel("Six-digit code").fill(currentCode(secret));
  await button(page, "Continue").click();
  await expect(page.getByRole("heading", { name: "Save your recovery codes" })).toBeVisible();
  const codes = await page.getByRole("listitem").allTextContents();
  expect(codes).toHaveLength(10);
  for (const width of [1440, 320, 375]) {
    await page.setViewportSize({ width, height: 812 });
    const boxes = await page.getByRole("listitem").evaluateAll((items) => items.map((item) => item.getBoundingClientRect()));
    expect(new Set(boxes.map(({ y }) => y)).size, `one code per line at ${width} px`).toBe(10);
    for (const { height } of boxes) expect(height, `no code breaks at ${width} px`).toBeLessThan(30);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width);
  }
  await button(page, "I saved my codes").click();
  await expect(page).toHaveURL(`${APP}/portal`);

  for (const works of [true, false]) {
    await page.goto(`${APP}/portal`);
    await button(page, "Log out").click();
    await fillLogin(page);
    await page.getByText("Use a recovery code instead").click();
    await page.getByLabel("Recovery code").fill(codes[0]);
    await button(page, "Sign in with it").click();
    if (!works) break;
    await expect(page).toHaveURL(`${APP}/portal`);
  }
  await expect(page.getByRole("alert").getByText("it was used before")).toBeVisible();
});

test("the owner lets a dealer set up a new app, which signs them out", async ({ page, browser }) => {
  const dealerPage = await (await browser.newContext()).newPage();
  await signIn(dealerPage);
  await signIn(page, OWNER);
  await page.goto(`${APP}/admin/dealers/aamotorpdx`);
  const row = page.getByRole("row", { name: new RegExp(DEALER) });
  await expect(row).toContainText("On");
  await button(page, "Reset second step").click();
  await expect(page.getByRole("heading", { name: `Let ${DEALER} set up a new app?` })).toBeFocused();
  await button(page, "Yes, reset it").click();
  await expect(row).toContainText("Set up at next login");
  await dealerPage.reload();
  await expect(dealerPage).toHaveURL(/\/login/);
  await fillLogin(dealerPage);
  await expect(dealerPage.getByRole("heading", { name: "Set up your second step" })).toBeVisible();
  await dealerPage.context().close();
});

test("the owner deletes an application, then the whole lead, each after a confirmation; a dealer can't", async ({ page, browser }) => {
  const { lead, creditApp } = await makeApplication({ lead: { firstName: "Marisol", lastName: "Trentham" } });
  await addScan(creditApp, PNG, "image/png");
  const dealerPage = await (await browser.newContext()).newPage();
  await signIn(dealerPage);
  await dealerPage.goto(`${APP}/portal/leads/${lead.id}`);
  await expect(view(dealerPage)).toBeVisible();
  await expect(button(dealerPage, "Delete everything")).toHaveCount(0);
  await dealerPage.context().close();

  await signIn(page, OWNER);
  await page.goto(`${APP}/portal/leads/${lead.id}`);
  await button(page, "Delete the credit application").click();
  await expect(page.getByText("the car that was chosen for it, if any, stay")).toBeVisible();
  await button(page, "Keep it").click();
  expect((await prisma.creditApp.findFirstOrThrow()).encrypted).not.toBe("");
  await button(page, "Delete the credit application").click();
  await button(page, "Yes, delete the application").click();
  await expect(page.getByText("before the 90 days were over")).toBeVisible();
  await expect(view(page)).toHaveCount(0);
  expect(await prisma.creditApp.findFirstOrThrow()).toMatchObject({ encrypted: "", idScanKey: null });
  await button(page, "Delete this lead").click();
  await button(page, "Yes, delete everything").click();
  await expect(page).toHaveURL(`${APP}/admin/dealers/aamotorpdx`);
  await expect(page.getByText("No leads yet")).toBeVisible();
  expect(await prisma.lead.count()).toBe(0);
});

test.describe("without JavaScript", () => {
  test.use({ javaScriptEnabled: false });
  test("signing in and out works", async ({ page }) => {
    await signIn(page);
    await button(page, "Log out").click();
    await expect(page).toHaveURL(`${APP}/login`);
  });
});
