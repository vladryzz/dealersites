import { NextRequest } from "next/server";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test, vi } from "vitest";
import { allDealers, getDealer } from "@/dealers";
import { pausedPage } from "@/dealers/paused-page";
import { isPaused } from "@/dealers/website-state";
import { prisma } from "@/db/client";
import type { WebsiteState } from "@/generated/prisma/client";
import { middleware } from "@/middleware";
import { resetDb } from "./helpers/db";

// What a paused dealer's website answers. The state is read from the database as in the app, and only watched here.
vi.mock("@/dealers/website-state", { spy: true });

const dealer = getDealer("aamotorpdx");
const HOST = "aamotorpdx.localhost:3000";
const OLD_ADDRESS = "/old-page";

const ask = (path: string, { host = HOST, method = "GET", headers = {} }: { host?: string; method?: string; headers?: Record<string, string> } = {}) =>
  middleware(new NextRequest(`http://${host}${path}`, { method, headers: { host, ...headers } }));
const forwarded = (res: Response, name: string) => res.headers.get(`x-middleware-request-${name}`);

/** Each change is seen at once: a minute has passed since the last question. */
let now = Date.now();
async function set(websiteState: WebsiteState) {
  await prisma.dealerAccount.upsert({ where: { dealerSlug: dealer.slug }, create: { dealerSlug: dealer.slug, websiteState }, update: { websiteState } });
  vi.setSystemTime((now += 60_000));
}

beforeAll(() => void (dealer.redirects[OLD_ADDRESS] = "/visit"));
afterAll(async () => {
  delete dealer.redirects[OLD_ADDRESS];
  await resetDb(); // the other files call the middleware too
});
beforeEach(async () => {
  vi.useFakeTimers({ toFake: ["Date"], now });
  vi.stubEnv("PLATFORM_SENDING_DOMAIN", "platform.example.com");
  await resetDb();
  await set("PAUSED");
  vi.mocked(isPaused).mockClear();
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
});

async function expectPausedPage(res: Response, message: string) {
  expect(res.status, message).toBe(503);
  expect(Object.fromEntries(res.headers), message).toMatchObject({
    "content-type": "text/html; charset=utf-8",
    "retry-after": "86400",
    "cache-control": "no-store",
  });
  expect(await res.text(), message).toBe(pausedPage(dealer));
}

describe("a paused dealer", () => {
  test("every page, form action and route of a paused dealer answers 503", async () => {
    for (const path of ["/", "/finance", "/finance/", "/cars/x", OLD_ADDRESS, `${OLD_ADDRESS}/`, "/nothing-here", "/api/form-token", "/share.png", "/sitemap.xml"]) {
      await expectPausedPage(await ask(path), path);
      await expectPausedPage(await ask(path, { method: "POST", headers: { "next-action": "0".repeat(42) } }), `POST ${path}`);
    }
  });

  test("on every address the dealer has", async () => {
    const domain = dealer.domains[0].replace(/^www\./, "");
    for (const host of [domain, `www.${domain}`, `${domain.toUpperCase()}:443`]) await expectPausedPage(await ask("/", { host }), host);
  });

  test("a soft visit, also around the form, ends at the plain page", async () => {
    const soft = { "sec-fetch-dest": "empty", rsc: "1" };
    await expectPausedPage(await ask("/about", { headers: soft }), "/about");
    await expectPausedPage(await ask("/finance", { headers: soft }), "to the form");
    await expectPausedPage(await ask("/about", { headers: { ...soft, referer: `http://${HOST}/finance` } }), "from the form");
  });

  test("its icon and robots.txt still answer", async () => {
    for (const path of ["/favicon.ico", "/dealer-icon", "/robots.txt"]) {
      const res = await ask(path);
      expect(res.status, path).toBe(200);
      expect(forwarded(res, "x-dealer-slug"), path).toBe(dealer.slug);
    }
    for (const path of ["/robots.txt/x", "/favicon.ico.html", "/x/robots.txt"]) await expectPausedPage(await ask(path), path);
  });

  test("the portal, the admin and the scheduled jobs never ask", async () => {
    const platform = "app.platform.example.com";
    for (const path of ["/login", "/portal", "/portal/leads/abc", "/admin", `/admin/dealers/${dealer.slug}`, "/api/health", "/api/webhooks/resend", "/favicon.ico"]) {
      expect((await ask(path, { host: platform })).status, path).toBe(200);
    }
    for (const host of [HOST, platform, "cron.vercel.example"]) {
      for (const job of ["purge-pii", "retry-leads", "import-inventory"]) expect((await ask(`/api/cron/${job}`, { host })).status, `${host} ${job}`).toBe(200);
    }
    expect(isPaused).not.toHaveBeenCalled();
  });

  test("an unknown host is 404 also when a dealer is paused", async () => {
    for (const host of ["evil.example.com", "other.localhost:3000", ""]) {
      const res = await ask("/", { host: host || "x", headers: { host, "x-dealer-slug": dealer.slug } });
      expect([res.status, await res.text()], host).toEqual([404, "Not found"]);
    }
    expect(isPaused).not.toHaveBeenCalled();
    expect((await ask("/portal")).status).toBe(404);
  });

  test("the website opens again", async () => {
    await expectPausedPage(await ask("/"), "paused");
    await set("ACTIVE");
    const res = await ask("/");
    expect([res.status, forwarded(res, "x-dealer-slug")]).toEqual([200, dealer.slug]);
  });
});

test("payment due changes nothing for shoppers", async () => {
  const answers = async () => {
    const all = [];
    for (const path of ["/", "/finance", "/cars/x", OLD_ADDRESS, "/api/form-token", "/robots.txt"]) {
      const res = await ask(path);
      // The nonce is new each time.
      all.push([path, res.status, JSON.stringify([...res.headers]).replace(/nonce-[\w+/=]+/g, "nonce"), await res.text()]);
    }
    return all;
  };
  await set("ACTIVE");
  const active = await answers();
  expect(active.map(([, status]) => status)).toEqual([200, 200, 200, 301, 200, 200]);
  await set("PAYMENT_DUE");
  expect(await answers()).toEqual(active);
  expect(isPaused).toHaveBeenCalledWith(dealer.slug, expect.any(Number), false);
});

describe("the plain page", () => {
  test("says who it is and what to do", () => {
    const page = pausedPage(dealer);
    expect(page).toMatch(/^<!doctype html>\n<html lang="en">/);
    expect(page).toContain("<title>A&amp;A MOTOR PDX</title>");
    expect(page).toContain('<meta name="viewport" content="width=device-width, initial-scale=1">');
    expect(page).toContain("This website is currently unavailable.");
    expect(page).toContain("Please check back later.");
  });

  test("the page has no script, form or phone number, and escapes the name", () => {
    for (const { name, phone } of allDealers()) expect([name, phone]).not.toContain("");
    const page = pausedPage({ ...dealer, name: `<script>alert("1")</script> & 'Sons'` });
    expect(page.match(/&lt;script&gt;alert\(&quot;1&quot;\)&lt;\/script&gt; &amp; &#39;Sons&#39;/g)).toHaveLength(2);
    // Nothing to run, send or load, and nothing that only we should know.
    expect(page).not.toMatch(/<(?:script|form|input|button|a|img|link|iframe)\b|\son\w+=|https?:|url\(|noindex|paus|pay/i);
    expect(page).not.toContain(dealer.phone);
    expect(page.replace(/\D/g, "")).not.toContain(dealer.phone.replace(/\D/g, ""));
    expect(page).not.toContain("tel:");
  });
});
