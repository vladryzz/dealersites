import { expect, test, type Page } from "@playwright/test";
import { prisma } from "@/db/client";
import { resetDb } from "../tests/helpers/db";
import { byVin, collectErrors, seedInventory } from "./helpers";

// The look of the home page: what is at its top, the header on it, and the search.

/** The server whose home page has a sample video. See playwright.config.ts. */
const WITH_VIDEO = "http://aamotorpdx.localhost:3101/";

const picture = (fill: string) => ({
  contentType: "image/svg+xml",
  body: `<svg xmlns="http://www.w3.org/2000/svg" width="1600" height="900"><rect width="1600" height="900" fill="${fill}"/></svg>`,
});
const servePhotos = (page: Page, fill = "#b9b2a5") => page.route("https://photos.example.com/**", (route) => route.fulfill(picture(fill)));

/** Two seconds of moving grey, made by the browser itself. */
const makeClip = (page: Page) =>
  page.evaluate(async () => {
    const canvas = Object.assign(document.createElement("canvas"), { width: 64, height: 36 });
    const context = canvas.getContext("2d")!;
    const recorder = new MediaRecorder(canvas.captureStream(20), { mimeType: "video/webm;codecs=vp8" });
    const parts: Blob[] = [];
    recorder.ondataavailable = ({ data }) => parts.push(data);
    const done = new Promise((resolve) => (recorder.onstop = resolve));
    recorder.start();
    for (let i = 0; i < 40; i++) {
      context.fillStyle = `rgb(${i * 6} ${i * 6} ${i * 6})`;
      context.fillRect(0, 0, 64, 36);
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
    recorder.stop();
    await done;
    return [...new Uint8Array(await new Blob(parts).arrayBuffer())];
  });

let clip: Buffer;

type Answer = "plays" | "is missing" | "is damaged";

/** Answers for the sample's still and its two formats. Returns the formats asked for so far. */
async function serveVideo(page: Page, answers: { webm?: Answer; mp4?: Answer } = {}) {
  const asked: string[] = [];
  await servePhotos(page);
  await page.route("https://video.example.com/still.svg", (route) => route.fulfill(picture("#777")));
  for (const format of ["webm", "mp4"] as const) {
    await page.route(`https://video.example.com/sample.${format}`, (route) => {
      asked.push(format);
      const { [format]: answer = "plays" } = answers;
      if (answer === "is missing") return route.fulfill({ status: 404 });
      return route.fulfill({ contentType: `video/${format}`, body: answer === "plays" ? clip : "not a video" });
    });
  }
  return asked;
}

const heroStill = (page: Page) => page.locator("[data-hero] img");
const video = (page: Page) => page.locator("[data-hero] video");
const isMoving = (page: Page) => video(page).evaluate((v: HTMLVideoElement) => !v.paused && v.readyState > 2);
const cards = (page: Page) => page.locator("#cars article");

test.beforeAll(async ({ browser }) => {
  // After a failure this runs again for what is left, which may be the tests without JavaScript.
  const page = await browser.newPage({ javaScriptEnabled: true });
  clip = Buffer.from(await makeClip(page));
  await page.close();
});
test.beforeEach(seedInventory);
test.afterAll(() => prisma.$disconnect());

test("without a video the home page opens with the newest car's photo, and no button", async ({ page }) => {
  await servePhotos(page);
  await page.goto("/");
  await expect(heroStill(page)).toHaveAttribute("src", /^https:\/\/photos\.example\.com\//);
  await expect(video(page)).toHaveCount(0);
  await expect(page.getByRole("button", { name: /video/ })).toHaveCount(0);
});

test("without any photo, or with one that fails, the top is black", async ({ page }) => {
  await page.route("https://photos.example.com/**", (route) => route.abort());
  await page.goto("/");
  await expect(heroStill(page)).toHaveCount(0);
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
  await resetDb();
  await page.goto("/");
  await expect(heroStill(page)).toHaveCount(0);
  await expect(page.locator("[data-hero]")).toHaveCSS("background-color", "rgb(0, 0, 0)");
});

test("the video starts by itself, stops and goes on with its button, and stops out of sight", async ({ page }) => {
  const asked = await serveVideo(page);
  const errors = collectErrors(page);
  await page.goto(WITH_VIDEO);
  const pause = page.getByRole("button", { name: "Pause video" });
  const play = page.getByRole("button", { name: "Play video" });
  await expect(pause).toBeVisible();
  await expect.poll(() => isMoving(page)).toBe(true);
  await expect(video(page)).toHaveCSS("opacity", "1");
  expect(await video(page).evaluate((v: HTMLVideoElement) => [v.muted, v.loop, v.playsInline])).toEqual([true, true, true]);

  const cars = page.locator("#cars-heading");
  await cars.evaluate((e) => window.scrollTo(0, e.getBoundingClientRect().top + 600));
  await expect.poll(() => isMoving(page)).toBe(false);
  await page.evaluate(() => window.scrollTo(0, 0));
  await expect.poll(() => isMoving(page)).toBe(true);

  await pause.click();
  await expect(play).toBeFocused();
  expect(await isMoving(page)).toBe(false);
  // Somebody who stopped it doesn't want it back.
  await cars.evaluate((e) => window.scrollTo(0, e.getBoundingClientRect().top + 600));
  await page.waitForTimeout(200);
  await page.evaluate(() => window.scrollTo(0, 0));
  await page.waitForTimeout(200);
  expect(await isMoving(page)).toBe(false);
  await play.click();
  await expect(pause).toBeVisible();
  expect(asked.length).toBeGreaterThan(0);
  expect(errors).toEqual([]);
});

test("the video waits until the page has loaded", async ({ page }) => {
  const asked = await serveVideo(page);
  let release = () => {};
  const held = new Promise<void>((resolve) => (release = resolve));
  await page.route("https://video.example.com/still.svg", async (route) => {
    await held;
    await route.fulfill(picture("#777"));
  });
  await page.goto(WITH_VIDEO, { waitUntil: "domcontentloaded" });
  await expect(page.getByRole("button", { name: "Play video" })).toBeVisible();
  await page.waitForTimeout(300);
  expect(asked).toEqual([]);
  release();
  await expect.poll(() => asked.length).toBeGreaterThan(0);
});

for (const [why, connection] of Object.entries({
  "with reduced motion": null,
  "with data saving": { saveData: true, effectiveType: "4g" },
  "on 3G": { saveData: false, effectiveType: "3g" },
})) {
  test(`the video isn't loaded ${why}, until somebody presses play`, async ({ page }) => {
    if (connection) await page.addInitScript((value) => Object.defineProperty(navigator, "connection", { value }), connection);
    else await page.emulateMedia({ reducedMotion: "reduce" });
    const asked = await serveVideo(page);
    await page.goto(WITH_VIDEO, { waitUntil: "load" });
    const play = page.getByRole("button", { name: "Play video" });
    await expect(play).toBeVisible();
    await page.waitForTimeout(300);
    expect(asked).toEqual([]);
    await expect(heroStill(page)).toBeVisible();
    await play.click();
    await expect(page.getByRole("button", { name: "Pause video" })).toBeVisible();
    await expect.poll(() => isMoving(page)).toBe(true);
  });
}

for (const answer of ["is missing", "is damaged"] as const) {
  test(`a first format that ${answer} leaves the video to the second`, async ({ page }) => {
    const asked = await serveVideo(page, { webm: answer });
    await page.goto(WITH_VIDEO);
    await expect(page.getByRole("button", { name: "Pause video" })).toBeVisible();
    await expect.poll(() => isMoving(page)).toBe(true);
    await expect(video(page)).toHaveCSS("opacity", "1");
    expect(new Set(asked)).toEqual(new Set(["webm", "mp4"]));
  });
}

test("a video that fails in every format leaves the still, without a word or a dead button", async ({ page }) => {
  const asked = await serveVideo(page, { webm: "is missing", mp4: "is damaged" });
  await page.goto(WITH_VIDEO);
  await expect.poll(() => asked).toContain("mp4");
  await expect(video(page)).toHaveCount(0);
  await expect(page.getByRole("button", { name: /video/ })).toHaveCount(0);
  await expect(heroStill(page)).toBeVisible();
});

test("a video that is scrolled out of sight from the start isn't loaded", async ({ page }) => {
  for (const [width, height] of [[375, 812], [1440, 900]]) {
    await page.setViewportSize({ width, height });
    const asked = await serveVideo(page);
    await page.goto(`${WITH_VIDEO}?q=honda#cars`, { waitUntil: "load" });
    await expect(page.locator("#cars-heading")).toBeInViewport();
    await page.waitForTimeout(500);
    expect(asked, `${width} px`).toEqual([]);
    await page.evaluate(() => window.scrollTo(0, 0));
    await expect.poll(() => isMoving(page)).toBe(true);
  }
});

test("a tap on Cars stops the video, which is then under the header", async ({ page }) => {
  await serveVideo(page);
  await page.goto(WITH_VIDEO);
  await expect.poll(() => isMoving(page)).toBe(true);
  await page.getByRole("banner").getByRole("link", { name: "Cars", exact: true }).click();
  await expect(page.locator("#cars-heading")).toBeInViewport();
  await expect.poll(() => isMoving(page)).toBe(false);
});

for (const [width, height] of [[812, 375], [568, 320], [667, 375]]) {
  test(`a phone held sideways, ${width} x ${height}, shows headline, search and the whole menu`, async ({ page }) => {
    await page.setViewportSize({ width, height });
    await serveVideo(page);
    await page.goto(WITH_VIDEO);
    for (const part of [page.getByRole("heading", { level: 1 }), page.getByRole("search"), page.getByRole("button", { name: /video/ })])
      await expect(part).toBeInViewport({ ratio: 1 });
    const header = (await page.getByRole("banner").boundingBox())!;
    expect((await page.getByRole("heading", { level: 1 }).boundingBox())!.y).toBeGreaterThanOrEqual(header.height);
    await page.locator("summary").click();
    const last = page.getByRole("banner").getByRole("link", { name: "FAQ" });
    await last.scrollIntoViewIfNeeded();
    await expect(last).toBeInViewport({ ratio: 1 });
  });
}

test("only the home page has a video", async ({ page }) => {
  const asked = await serveVideo(page);
  for (const path of ["about", "finance", "cars/2020-honda-civic-000001"]) {
    await page.goto(WITH_VIDEO + path, { waitUntil: "load" });
    await expect(page.locator("video, [data-hero]")).toHaveCount(0);
  }
  expect(asked).toEqual([]);
});

const WHITE = "rgb(255, 255, 255)";
const INK = "rgb(10, 10, 10)";

test("the bar is dark glass on the picture and light glass on white, also with the menu open", async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 812 });
  await servePhotos(page);
  await page.goto("/");
  const header = page.getByRole("banner");
  const name = header.getByRole("link", { name: "A&A MOTOR PDX" });
  await expect(name).toHaveCSS("color", WHITE);
  await expect(header).not.toHaveAttribute("data-scrolled");

  await page.locator("summary").click();
  await expect(name).toHaveCSS("color", WHITE);
  await page.keyboard.press("Escape");

  await page.evaluate(() => window.scrollTo(0, 41));
  await expect(header).toHaveAttribute("data-scrolled");
  await expect(name).toHaveCSS("color", WHITE);
  await page.locator("#cars-heading").evaluate((e) => window.scrollTo(0, e.getBoundingClientRect().top + window.scrollY));
  await expect(name).toHaveCSS("color", INK);
  await expect(header).toBeInViewport();
  // From the top of one page to the top of another, without any scrolling.
  await page.evaluate(() => window.scrollTo(0, 0));
  await expect(name).toHaveCSS("color", WHITE);
  await page.locator("summary").click();
  await header.getByRole("link", { name: "About" }).click();
  await expect(page).toHaveURL("/about");
  await expect(name).toHaveCSS("color", INK);
  await name.click();
  await expect(name).toHaveCSS("color", WHITE);
});

test.describe("without JavaScript", () => {
  test.use({ javaScriptEnabled: false });

  test("the header scrolls away with the picture, so it is never white on white", async ({ page }) => {
    await servePhotos(page);
    await page.goto("/");
    await expect(page.getByRole("banner")).toBeInViewport();
    await page.goto("/#cars");
    await expect(page.locator("#cars-heading")).toBeInViewport();
    await expect(page.getByRole("banner")).not.toBeInViewport();
  });

  test("search answers with type and sort, and the video's button isn't there", async ({ page }) => {
    await serveVideo(page);
    await page.goto(`${WITH_VIDEO}?sort=price`);
    await expect(page.getByRole("button", { name: /video/ })).toHaveCount(0);
    await page.getByRole("searchbox").fill("honda");
    await page.getByRole("button", { name: "Search" }).click();
    await expect(page).toHaveURL(`${WITH_VIDEO}?q=honda&sort=price#cars`);
    await expect(cards(page).getByRole("heading")).toHaveText(["2020 Honda Civic EX", "2021 Honda Odyssey EX-L"]);
    const types = page.getByRole("navigation", { name: "Vehicle type" }).getByRole("link");
    await expect(types).toHaveText(["All", "Cars", "Vans"]);
    await types.filter({ hasText: "Vans" }).click();
    await expect(page).toHaveURL(`${WITH_VIDEO}?q=honda&type=van&sort=price#cars`);
    await expect(cards(page).getByRole("heading")).toHaveText(["2021 Honda Odyssey EX-L"]);
    await expect(page.getByRole("searchbox")).toHaveValue("honda");
  });
});

test("a search without a hit says so and offers all cars", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("searchbox").fill('<b>"tesla" 9000%');
  await page.getByRole("searchbox").press("Enter");
  await expect(page.getByText('No cars match “<b>"tesla" 9000%”')).toBeInViewport();
  await expect(cards(page)).toHaveCount(0);
  await page.getByRole("link", { name: "See all 12 vehicles" }).click();
  await expect(page).toHaveURL("/#cars");
  await expect(cards(page)).toHaveCount(12);
  await expect(page.getByRole("searchbox")).toHaveValue("");
});

test("several words, a year, and clearing the search", async ({ page }) => {
  await page.goto("/?q=2020+civic&sort=price");
  await expect(cards(page).getByRole("heading")).toHaveText(["2020 Honda Civic EX"]);
  await expect(page.getByText("1 match for “2020 civic”.")).toBeVisible();
  await page.getByRole("link", { name: "Clear search" }).click();
  await expect(page).toHaveURL("/?sort=price#cars");
  await expect(cards(page)).toHaveCount(12);
});

test("people search the way they talk", async ({ page }) => {
  await page.goto("/?q=used+hondas+for+sale");
  await expect(cards(page).getByRole("heading")).toHaveText(["2021 Honda Odyssey EX-L", "2020 Honda Civic EX"]);
  await page.goto("/?q=used+cars");
  await expect(cards(page)).toHaveCount(12);
  await page.goto("/?q=dodge+ram");
  await expect(cards(page).getByRole("heading")).toHaveText(["2014 Ram 1500 Tradesman"]);
});

test("a single car needs no types and no sorting, unless one was sold", async ({ page }) => {
  await prisma.vehicle.deleteMany({ where: { vin: { notIn: ["TSTSAMPLE00000001", "TSTSAMPLE00000002"] } } });
  await prisma.vehicle.update({ where: byVin("02"), data: { status: "SOLD", soldAt: new Date() } });
  const types = page.getByRole("navigation", { name: "Vehicle type" });
  await page.goto("/");
  await expect(types.getByRole("link")).toHaveText(["All", "Cars", "Sold"]);
  await prisma.vehicle.delete({ where: byVin("02") });
  await page.goto("/");
  await expect(cards(page)).toHaveCount(1);
  await expect(types).toHaveCount(0);
  await expect(page.getByRole("navigation", { name: "Sort" })).toHaveCount(0);
});

test("a field with an error is in view with its label, below the header", async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 600 });
  await page.goto("/finance");
  await page.getByRole("button", { name: "Continue" }).click();
  const field = page.getByLabel("First name");
  await expect(field).toBeFocused();
  const header = (await page.getByRole("banner").boundingBox())!;
  const label = (await page.locator('label[for="firstName"]').boundingBox())!;
  expect(label.y).toBeGreaterThanOrEqual(header.y + header.height);
});

test("the way back from a car keeps the search", async ({ page }) => {
  await page.goto("/?q=civic");
  await cards(page).getByRole("link", { name: /Honda Civic/ }).first().click();
  await expect(page).toHaveURL(/\/cars\/.+\?q=civic$/);
  await page.getByRole("link", { name: "All vehicles" }).click();
  await expect(page).toHaveURL("/?q=civic#cars");
  await expect(page.getByRole("searchbox")).toHaveValue("civic");
});

test("the menu marks the page that is open", async ({ page }) => {
  const current = page.getByRole("banner").locator("nav:visible [aria-current]");
  await page.goto("/finance");
  await expect(current).toHaveText("Financing");
  await expect(current).toHaveAttribute("aria-current", "page");
  await page.goto("/cars/2020-honda-civic-000001");
  await expect(current).toHaveText("Cars");
  await page.setViewportSize({ width: 375, height: 812 });
  await page.goto("/faq");
  await page.locator("summary").click();
  await expect(current).toHaveText("FAQ");
});

// The form has a strict policy of its own, and loads nothing from other hosts.
test("from the credit application to the home page, its video from another host plays", async ({ page }) => {
  const errors = collectErrors(page);
  const asked = await serveVideo(page);
  await page.goto(`${WITH_VIDEO}finance`);
  await expect(page.getByLabel("First name")).toBeVisible();
  await page.getByRole("banner").getByRole("link").first().click();
  await expect(page).toHaveURL(WITH_VIDEO);
  await expect.poll(() => isMoving(page)).toBe(true);
  expect(asked.length).toBeGreaterThan(0);
  expect(errors).toEqual([]);
});

test("from the credit application back to the car, its photos from another host are there", async ({ page }) => {
  const errors = collectErrors(page);
  await servePhotos(page);
  const photo = page.locator('main img[src^="https://photos.example.com/"]').first();
  await page.goto("/cars/2020-honda-civic-000001");
  await expect(photo).toBeVisible();
  await page.getByRole("main").getByRole("link", { name: /financ/i }).first().click();
  await expect(page.getByText(/^For the 2020 Honda Civic/)).toBeVisible();
  await page.goBack();
  await expect(photo).toBeVisible();
  expect(await photo.evaluate((image: HTMLImageElement) => image.naturalWidth)).toBeGreaterThan(0);
  expect(errors).toEqual([]);
});

test("the phone's menu and the dealer's name leave a part-filled application after one question", async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 812 });
  const asked: string[] = [];
  let answer = false;
  page.on("dialog", async (dialog) => {
    asked.push(dialog.type());
    await (answer ? dialog.accept() : dialog.dismiss());
  });
  const menu = page.locator("header details");
  const ways = {
    "/visit": async () => {
      await menu.locator("summary").click();
      await menu.getByRole("link", { name: "Visit" }).click();
    },
    "/": () => page.getByRole("banner").getByRole("link").first().click(),
  };
  for (const [target, leave] of Object.entries(ways)) {
    asked.length = 0;
    answer = false;
    await page.goto("/finance");
    await page.getByLabel("First name").pressSequentially("Testy");
    await leave();
    await expect.poll(() => asked).toEqual(["confirm"]);
    await expect(page).toHaveURL("/finance");
    await expect(page.getByLabel("First name")).toHaveValue("Testy");
    await expect(menu, "nothing covers the form after a no").not.toHaveAttribute("open");
    answer = true;
    await leave();
    await expect(page).toHaveURL(target);
    expect(asked).toEqual(["confirm", "confirm"]);
  }
});

test("a shared link has a picture: the car's photo, or the dealer's name", async ({ page, request }) => {
  const shared = async (url: string) => {
    await page.goto(url);
    return page.locator('meta[property="og:image"]').getAttribute("content");
  };
  await prisma.vehicle.update({ where: byVin("02"), data: { photos: [] } });
  for (const url of ["/", "/about", "/cars/2019-toyota-tacoma-000002"]) expect(await shared(url), url).toBe("https://www.aamotorpdx.com/share.png");
  expect(await shared("/cars/2020-honda-civic-000001")).toMatch(/^https:\/\/photos\.example\.com\//);
  const answer = await request.get("/share.png");
  expect(answer.headers()["content-type"]).toBe("image/png");
  expect((await answer.body()).length).toBeGreaterThan(5_000);
});

type Box = { x: number; y: number; width: number; height: number };

/** WCAG contrast of white with the brightest pixel in each box, and of the black text with the darkest, as the page is drawn right now. */
async function contrastIn(page: Page, boxes: Box[]) {
  const shot = (await page.screenshot()).toString("base64");
  return page.evaluate(
    async ([png, areas]) => {
      const image = await createImageBitmap(await (await fetch(`data:image/png;base64,${png}`)).blob());
      const canvas = Object.assign(document.createElement("canvas"), { width: image.width, height: image.height });
      const context = canvas.getContext("2d")!;
      context.drawImage(image, 0, 0);
      const linear = (v: number) => (v / 255 <= 0.04045 ? v / 255 / 12.92 : ((v / 255 + 0.055) / 1.055) ** 2.4);
      return areas.map(({ x, y, width, height }) => {
        const { data } = context.getImageData(x, y, Math.ceil(width), Math.ceil(height));
        let brightest = 0;
        let darkest = 1;
        for (let i = 0; i < data.length; i += 4) {
          const light = 0.2126 * linear(data[i]) + 0.7152 * linear(data[i + 1]) + 0.0722 * linear(data[i + 2]);
          brightest = Math.max(brightest, light);
          darkest = Math.min(darkest, light);
        }
        return { white: 1.05 / (brightest + 0.05), ink: (darkest + 0.05) / (linear(10) + 0.05) };
      });
    },
    [shot, boxes] as const,
  );
}

/** Only the ground, without the words and edges themselves. */
const WITHOUT_WORDS = "header *, [data-hero] h1, [data-hero] p { color: transparent !important; border-color: transparent !important; transition: none !important }";
/** The words and the menu's icon on the bar's glass. Its main button has a ground of its own, and the icon's button reaches the bright rim. */
const ON_GLASS = "header a:visible:not([data-solid], .glass-panel *), header .menu-lines:visible";
const boxesOf = async (page: Page, words: string) =>
  (await Promise.all((await page.locator(words).all()).map((word) => word.boundingBox()))).filter((box) => box !== null && box.y >= 0) as Box[];

for (const [width, height] of [[320, 568], [812, 375], [375, 812], [768, 1024], [1440, 900], [1920, 1080]]) {
  test(`white text on a pure white picture has at least 4.5:1 at ${width} px`, async ({ page }) => {
    await page.setViewportSize({ width, height });
    await servePhotos(page, "#ffffff");
    await page.goto("/");
    await expect(heroStill(page)).toBeVisible();
    const header = page.getByRole("banner");
    await page.waitForTimeout(1_500); // the picture settles
    const words = `[data-hero] h1, [data-hero] p, ${ON_GLASS}`;
    expect((await boxesOf(page, words)).length).toBeGreaterThan(3);
    await page.addStyleTag({ content: WITHOUT_WORDS });
    for (const scrolled of [0, 40]) {
      await page.evaluate((y) => window.scrollTo(0, y), scrolled);
      await expect(header).not.toHaveAttribute("data-scrolled");
      for (const { white } of await contrastIn(page, await boxesOf(page, words))) expect(white, `scrolled ${scrolled}`).toBeGreaterThanOrEqual(4.5);
    }
    // Further down the veil is lighter, so the glass is darker. Here also with the search, a white field, behind it.
    const search = (await page.getByRole("search").boundingBox())!.y + (await page.evaluate(() => window.scrollY));
    for (const scrolled of [41, height / 3, search]) {
      await page.evaluate((y) => window.scrollTo(0, y), scrolled);
      await expect(header).toHaveAttribute("data-scrolled");
      await expect(header).toHaveAttribute("data-dark");
      await page.waitForTimeout(600);
      for (const { white } of await contrastIn(page, await boxesOf(page, ON_GLASS))) expect(white, `scrolled ${scrolled}`).toBeGreaterThanOrEqual(4.5);
    }
  });
}

for (const width of [375, 1440]) {
  test(`black text on the light glass over black photos has at least 4.5:1 at ${width} px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    await servePhotos(page, "#000000");
    await page.goto("/");
    await page.addStyleTag({ content: WITHOUT_WORDS });
    const photo = page.locator('#cars article img[src^="https://photos.example.com/"]').first();
    await photo.scrollIntoViewIfNeeded();
    await photo.evaluate((e) => window.scrollTo(0, e.getBoundingClientRect().top + window.scrollY - 5));
    await expect(page.getByRole("banner")).not.toHaveAttribute("data-dark");
    await page.waitForTimeout(1_000);
    const ratios = await contrastIn(page, await boxesOf(page, ON_GLASS));
    expect(ratios.length).toBeGreaterThan(1);
    for (const { ink } of ratios) expect(ink).toBeGreaterThanOrEqual(4.5);
  });
}
