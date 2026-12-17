import { afterEach, beforeAll, beforeEach, describe, expect, test, vi } from "vitest";
import { NextRequest } from "next/server";
import { DealerConfigSchema } from "@/dealers/schema";
import { chooseHero } from "@/dealers/hero";
import { allDealers, getDealer, resolveDealer } from "@/dealers";
import { isPlatformHost } from "@/auth/platform";
import { aamotorpdx } from "@/dealers/aamotorpdx";
import { withFacts } from "@/dealers/format";
import { config, middleware } from "@/middleware";
import { unstable_doesMiddlewareMatch } from "next/experimental/testing/server";
import { resetDb } from "./helpers/db";

beforeAll(() => resetDb()); // the middleware asks whether the dealer is paused
afterEach(() => vi.unstubAllEnvs());

describe("resolveDealer", () => {
  test("resolves A&A by its domain and www", () => {
    expect(resolveDealer("aamotorpdx.com")?.slug).toBe("aamotorpdx");
    expect(resolveDealer("www.aamotorpdx.com")?.slug).toBe("aamotorpdx");
  });
  test("resolves dev host <slug>.localhost:3000", () => {
    expect(resolveDealer("aamotorpdx.localhost:3000")?.slug).toBe("aamotorpdx");
  });
  test("is case-insensitive and ignores the port", () => {
    expect(resolveDealer("WWW.AAMotorPDX.com:8080")?.slug).toBe("aamotorpdx");
  });
  test("unknown host resolves to null", () => {
    expect(resolveDealer("evil.example.com")).toBeNull();
  });
  test("lookalike hosts resolve to null", () => {
    expect(resolveDealer("aamotorpdx.com.evil.com")).toBeNull();
    expect(resolveDealer("notaamotorpdx.com")).toBeNull();
    expect(resolveDealer("")).toBeNull();
  });
});

describe("getDealer", () => {
  test("returns the dealer for a known slug", () => {
    expect(getDealer("aamotorpdx").name).toBe("A&A MOTOR PDX");
  });
  test("throws for an unknown slug", () => {
    expect(() => getDealer("nope")).toThrow();
  });
});

describe("dealer config", () => {
  test("every registered dealer config passes the schema", () => {
    for (const d of allDealers()) expect(() => DealerConfigSchema.parse(d)).not.toThrow();
  });
  test("A&A has the known address, phone and hours", () => {
    const d = getDealer("aamotorpdx");
    expect(d.address).toEqual({ street: "5713 SE 82nd Ave", city: "Portland", state: "OR", zip: "97266" });
    expect(d.phone).toBe("(503) 386-2867");
    expect(d.hours.map((h) => [h.day, h.open, h.close])).toEqual([
      ["Monday", "10:00", "18:00"],
      ["Tuesday", "10:00", "18:00"],
      ["Wednesday", "10:00", "18:00"],
      ["Thursday", "10:00", "18:00"],
      ["Friday", "10:00", "18:00"],
      ["Saturday", "10:00", "15:00"],
      ["Sunday", undefined, undefined],
    ]);
    expect(d.smsEnabled).toBe(false);
  });
  test("reply template uses only known placeholders and promises nothing", () => {
    const { subject, body } = getDealer("aamotorpdx").replyTemplate;
    const found = new Set([...(subject + body).matchAll(/\{(\w+)\}/g)].map((m) => m[1]));
    const allowed = ["vehicle", "dealerName", "phone", "address", "hours"];
    for (const name of found) expect(allowed).toContain(name);
    expect(subject + body).not.toMatch(/\$|%|\bapr\b|\bfinanc|\bavailable\b|\bguarantee/i);
  });
  test("every dealer's reply template is signed with name, phone and address", () => {
    for (const { slug, replyTemplate } of allDealers()) {
      for (const placeholder of ["{dealerName}", "{phone}", "{address}"]) {
        expect(replyTemplate.body, slug).toContain(placeholder);
      }
    }
  });
  test("schema rejects an unknown template placeholder", () => {
    const d = structuredClone(getDealer("aamotorpdx"));
    d.replyTemplate.body = "Hi there, your {price} is ready";
    expect(() => DealerConfigSchema.parse(d)).toThrow();
    // No reviewer sees the template, so it may not repeat what a shopper typed.
    d.replyTemplate.body = "Hi {firstName}, thanks";
    expect(() => DealerConfigSchema.parse(d)).toThrow();
  });
  test("schema rejects a time zone that doesn't exist", () => {
    expect(getDealer("aamotorpdx").timeZone).toBe("America/Los_Angeles");
    expect(() => DealerConfigSchema.parse({ ...getDealer("aamotorpdx"), timeZone: "Portland time" })).toThrow(/timeZone/);
  });
  test("schema rejects a non-hex accent", () => {
    const d = structuredClone(getDealer("aamotorpdx"));
    d.brand.accent = "blue";
    expect(() => DealerConfigSchema.parse(d)).toThrow();
  });
});

describe("the dealer's accent and video", () => {
  const withBrand = (brand: object) => DealerConfigSchema.parse({ ...getDealer("aamotorpdx"), brand: { logoUrl: "/logo.svg", ...brand } });
  const withVideo = (heroVideo: unknown) => () => DealerConfigSchema.parse({ ...getDealer("aamotorpdx"), heroVideo });
  const video = { mp4: "https://media.example.com/lot.mp4", still: "/dealers/aamotorpdx/lot.jpg" };

  test("the accent may be left out, as A&A does", () => {
    expect(withBrand({}).brand.accent).toBeUndefined();
    expect(withBrand({ accent: "#1f3a5f" }).brand.accent).toBe("#1f3a5f");
    expect(getDealer("aamotorpdx").brand.accent).toBeUndefined();
  });
  test("an accent that isn't written as #rrggbb gets that one message, and none about its lightness", () => {
    for (const accent of ["orange", "#FFF", "white", "", "#ffffff80"]) {
      const brand = { ...structuredClone(getDealer("aamotorpdx").brand), accent };
      const result = DealerConfigSchema.safeParse({ ...structuredClone(getDealer("aamotorpdx")), brand });
      expect(result.error?.issues.map(({ message }) => message), accent).toEqual(["accent must be a #rrggbb hex color"]);
    }
  });
  test("an accent that a button would vanish in is refused, with the reason", () => {
    for (const accent of ["#ffffff", "#f2f2f2", "#ffe600", "#9fd3ff", "#ff9900"])
      expect(() => withBrand({ accent }), accent).toThrow(/accent is too light.*darker/);
    for (const accent of ["#e8590c", "#1c4fd0", "#b3261e", "#767676", "#000000"]) expect(() => withBrand({ accent }), accent).not.toThrow();
  });
  test("a video is optional; it needs an mp4 and a still, and may have a webm and a credit line", () => {
    expect(getDealer("aamotorpdx").heroVideo).toBeUndefined();
    expect(withVideo(undefined)).not.toThrow();
    expect(withVideo(video)).not.toThrow();
    expect(withVideo({ ...video, webm: "/dealers/aamotorpdx/lot.webm", credit: "Video: Jane Roe" })).not.toThrow();
    expect(withVideo({ mp4: video.mp4 })).toThrow(/still/);
    expect(withVideo({ webm: "/a.webm", still: video.still })).toThrow(/mp4/);
  });
  test("its addresses are https or a path of the site", () => {
    for (const address of ["http://media.example.com/lot.mp4", "//media.example.com/lot.mp4", "lot.mp4", "javascript:alert(1)", ""]) {
      expect(withVideo({ ...video, mp4: address }), address).toThrow(/mp4/);
    }
  });
});

describe("what the home page opens with", () => {
  const heroVideo = { mp4: "/lot.mp4", webm: "/lot.webm", still: "/lot.jpg", credit: "Video: Jane Roe" };
  const car = { year: 2020, make: "Honda", model: "Civic", trim: "EX", photos: ["https://photos.example.com/1.jpg"] };
  const carPhoto = { src: car.photos[0], alt: "2020 Honda Civic EX" };
  const SAMPLE = "https://media.example.com/sample.webm";

  test("the dealer's video with its still and credit, the smaller webm first", () => {
    expect(chooseHero({ heroVideo }, [car])).toEqual({
      still: { src: "/lot.jpg", alt: "" },
      video: [
        { src: "/lot.webm", type: "video/webm" },
        { src: "/lot.mp4", type: "video/mp4" },
      ],
      credit: "Video: Jane Roe",
    });
    expect(chooseHero({ heroVideo: { mp4: "/lot.mp4", still: "/lot.jpg" } }, []).video).toEqual([{ src: "/lot.mp4", type: "video/mp4" }]);
  });
  test("or else the photo of the newest car that has one", () => {
    expect(chooseHero({}, [{ ...car, photos: [] }, car, { ...car, year: 2010 }])).toEqual({ still: carPhoto });
  });
  test("or else nothing, which is a black area", () => {
    expect(chooseHero({}, [])).toEqual({});
    expect(chooseHero({}, [{ ...car, photos: [] }])).toEqual({});
  });
  test("outside production a sample address stands in for a dealer's video, and says so", () => {
    vi.stubEnv("SAMPLE_HERO_VIDEO", SAMPLE);
    const sample = { video: [{ src: SAMPLE, type: "video/webm" }], credit: expect.stringMatching(/sample/i) };
    expect(chooseHero({}, [car])).toEqual({ ...sample, still: carPhoto });
    vi.stubEnv("SAMPLE_HERO_STILL", "https://media.example.com/sample.jpg");
    expect(chooseHero({}, [car])).toEqual({ ...sample, still: { src: "https://media.example.com/sample.jpg", alt: "" } });
    vi.stubEnv("SAMPLE_HERO_CREDIT", "Sample video: Jane Roe, CC BY 3.0");
    expect(chooseHero({}, [car]).credit).toBe("Sample video: Jane Roe, CC BY 3.0");
    expect(chooseHero({ heroVideo }, [car]).credit).toBe("Video: Jane Roe");
    vi.stubEnv("SAMPLE_HERO_VIDEO", `${SAMPLE} https://media.example.com/sample.mp4`);
    expect(chooseHero({}, [car]).video).toEqual([
      { src: SAMPLE, type: "video/webm" },
      { src: "https://media.example.com/sample.mp4", type: "video/mp4" },
    ]);
  });
  test("production refuses the sample, whatever the host sets", () => {
    vi.stubEnv("SAMPLE_HERO_VIDEO", SAMPLE);
    vi.stubEnv("SAMPLE_HERO_STILL", "https://media.example.com/sample.jpg");
    vi.stubEnv("SAMPLE_HERO_CREDIT", "Sample video: Jane Roe, CC BY 3.0");
    vi.stubEnv("NODE_ENV", "production");
    expect(chooseHero({}, [car])).toEqual({ still: carPhoto });
    vi.stubEnv("E2E_BUILD", "1"); // the e2e run is a production build too
    expect(chooseHero({}, [car]).video).toBeDefined();
    vi.stubEnv("VERCEL", "1");
    expect(chooseHero({}, [car])).toEqual({ still: carPhoto });
  });
});

describe("TODO_FROM_OWNER placeholders", () => {
  const dealer = () => getDealer("aamotorpdx");

  test("are accepted outside production", () => {
    vi.stubEnv("NODE_ENV", "development");
    expect(() => DealerConfigSchema.parse(dealer())).not.toThrow();
  });
  test("are rejected when NODE_ENV=production", () => {
    vi.stubEnv("NODE_ENV", "production");
    expect(() => DealerConfigSchema.parse(dealer())).toThrow(/TODO_FROM_OWNER/);
  });
  test("are accepted in production when ALLOW_PLACEHOLDER_CONFIG=1", () => {
    vi.stubEnv("NODE_ENV", "production");
    vi.stubEnv("ALLOW_PLACEHOLDER_CONFIG", "1");
    expect(() => DealerConfigSchema.parse(dealer())).not.toThrow();
  });
  /** Everything filled in, with the legal approval still to come. */
  const filled = () => {
    const d = structuredClone(dealer());
    d.dealercenter = { companyId: "123", leadEmail: "leads@example.com", feedPath: "feeds/a.csv", fieldMap: { vin: "VIN" }, photoSeparator: "|" };
    d.notifyEmails = ["owner@example.com"];
    d.legalApprovedOn = "TODO_FROM_OWNER";
    return d;
  };
  test("a fully filled config passes in production", () => {
    vi.stubEnv("NODE_ENV", "production");
    expect(() => DealerConfigSchema.parse({ ...filled(), legalApprovedOn: "2026-01-15" })).not.toThrow();
  });
  test("production refuses a dealer whose legal texts nobody approved", () => {
    vi.stubEnv("NODE_ENV", "production");
    expect(() => DealerConfigSchema.parse(filled())).toThrow(/legalApprovedOn/);
    vi.stubEnv("ALLOW_PLACEHOLDER_CONFIG", "1");
    expect(() => DealerConfigSchema.parse(filled())).not.toThrow();
  });
  test("the host never takes the flag: Vercel builds with it refuse placeholders all the same", () => {
    vi.stubEnv("NODE_ENV", "production");
    vi.stubEnv("ALLOW_PLACEHOLDER_CONFIG", "1");
    vi.stubEnv("VERCEL", "1");
    expect(() => DealerConfigSchema.parse(dealer())).toThrow(/TODO_FROM_OWNER/);
    expect(() => DealerConfigSchema.parse({ ...filled(), legalApprovedOn: "2026-01-15" })).not.toThrow();
  });
  test("nobody can have approved the texts tomorrow, by the dealer's clock", () => {
    vi.useFakeTimers({ now: new Date("2027-01-16T07:30:00Z") }); // still the 15th in Portland
    try {
      expect(() => DealerConfigSchema.parse({ ...filled(), legalApprovedOn: "2027-01-15" })).not.toThrow();
      expect(() => DealerConfigSchema.parse({ ...filled(), legalApprovedOn: "2027-01-16" })).toThrow(/legalApprovedOn.*future/);
    } finally {
      vi.useRealTimers();
    }
  });
  test("legalApprovedOn is a real date or still open, never missing or a word", () => {
    for (const value of [undefined, "", "yes", "01/15/2027", "2027-02-30"]) {
      expect(() => DealerConfigSchema.parse({ ...filled(), legalApprovedOn: value }), String(value)).toThrow(/legalApprovedOn/);
    }
  });
});

describe("the texts of /about and /faq", () => {
  test("get their address, hours and phone from the config", () => {
    const { about, faq } = getDealer("aamotorpdx");
    const HOURS = "Monday to Friday 10 AM to 6 PM, Saturday 10 AM to 3 PM, Sunday closed";
    expect(about).toBe(`A&A MOTOR PDX is a car dealership at 5713 SE 82nd Ave, Portland, OR 97266. Our hours are ${HOURS}. Stop by, or call us at (503) 386-2867.`);
    expect(faq.map(({ a }) => a)).toEqual(["5713 SE 82nd Ave, Portland, OR 97266.", `${HOURS}.`, "Call us at (503) 386-2867."]);
    const moved = withFacts({ ...aamotorpdx, phone: "(503) 555-0100", hours: [{ day: "Monday" }] });
    expect(moved.about).toContain("Our hours are Monday closed. Stop by, or call us at (503) 555-0100.");
  });
  test("no dealer's text repeats a fact that the config already has", () => {
    for (const { about, faq, phone, address } of [aamotorpdx]) {
      for (const fact of [phone, address.street, address.zip, " AM", " PM"]) expect(about + faq.map(({ a }) => a).join(), fact).not.toContain(fact);
    }
  });
  test("schema refuses a placeholder that doesn't exist", () => {
    const d = getDealer("aamotorpdx");
    expect(() => DealerConfigSchema.parse({ ...d, about: "Open {times}" })).toThrow(/\{times\}/);
    expect(() => DealerConfigSchema.parse({ ...d, faq: [{ q: "When?", a: "{vehicle}" }] })).toThrow(/\{vehicle\}/);
  });
});

describe("redirects in a dealer's config", () => {
  const withRedirects = (redirects: Record<string, string>) => () => DealerConfigSchema.parse({ ...getDealer("aamotorpdx"), redirects });

  test("paths are fine, also one after another, with a filter, or only written differently", () => {
    expect(withRedirects({ "/a.aspx": "/b", "/b": "/about/", "/cars-for-sale": "/?make=Honda", "/About": "/about", "/sell/": "/sell" })).not.toThrow();
  });
  test("an old path that could never match is refused", () => {
    for (const path of ["https://aamotorpdx.com/inventory", "inventory.aspx", "//aamotorpdx.com/x", "", "/inventory.aspx?id=3", "/a#b"]) {
      expect(withRedirects({ [path]: "/" }), path).toThrow(/redirects/);
    }
  });
  test("the new address is a path of ours", () => {
    for (const path of ["https://aamotorpdx.com/about", "about", "//evil.example.com", ""]) expect(withRedirects({ "/old": path }), path).toThrow(/redirects/);
  });
  test("the same old path twice is refused, however it is written", () => {
    const listed: Record<string, string>[] = [{ "/a": "/b", "/A": "/c" }, { "/a/": "/b", "/a": "/b" }];
    for (const twice of listed) expect(withRedirects(twice), JSON.stringify(twice)).toThrow(/twice/);
  });
  test("circles are refused, however they are written and however long they are", () => {
    const circles: Record<string, string>[] = [{ "/a": "/b", "/b": "/a" }, { "/A/": "/b/", "/B": "/a?x=1" }, { "/a": "/b", "/b": "/c", "/c": "/a" }, { "/start": "/a", "/a": "/b", "/b": "/a" }];
    for (const circle of circles) {
      expect(withRedirects(circle), JSON.stringify(circle)).toThrow(/circle/);
    }
  });
});

/** The headers the page gets. Without this list Next passes on everything the client sent, so it must be there. */
const passedOn = (res: Response) => res.headers.get("x-middleware-override-headers")?.split(",");

describe("middleware", () => {
  const req = (host: string, path = "/", headers: Record<string, string> = {}) =>
    new NextRequest(`http://${host}${path}`, { headers: { host, ...headers } });
  const forwarded = (res: Response, name: string) => res.headers.get(`x-middleware-request-${name}`);

  test("sets x-dealer-slug for a known host", async () => {
    const res = await middleware(req("aamotorpdx.localhost:3000"));
    expect(res.status).toBe(200);
    expect(forwarded(res, "x-dealer-slug")).toBe("aamotorpdx");
  });
  test("returns 404 for an unknown host", async () => {
    expect((await middleware(req("evil.example.com"))).status).toBe(404);
  });
  test("overwrites a client-sent x-dealer-slug", async () => {
    const res = await middleware(req("aamotorpdx.localhost:3000", "/", { "x-dealer-slug": "other" }));
    expect(forwarded(res, "x-dealer-slug")).toBe("aamotorpdx");
  });
  test("a client-sent x-dealer-slug does not rescue an unknown host", async () => {
    const res = await middleware(req("evil.example.com", "/", { "x-dealer-slug": "aamotorpdx" }));
    expect(res.status).toBe(404);
  });
  test("exempts /api/cron/* from host resolution, even on an unknown host", async () => {
    const res = await middleware(req("cron.vercel.example", "/api/cron/import-inventory"));
    expect(res.status).toBe(200);
    expect(forwarded(res, "x-dealer-slug")).toBeNull();
  });
  test("the tab's icon follows the host like any page, so nobody can ask for another dealer's", async () => {
    for (const path of ["/favicon.ico", "/dealer-icon"]) {
      expect(forwarded(await middleware(req("aamotorpdx.localhost:3000", path)), "x-dealer-slug"), path).toBe("aamotorpdx");
      expect((await middleware(req("evil.example.com", path, { "x-dealer-slug": "aamotorpdx" }))).status, path).toBe(404);
      const portal = await middleware(req("app.localhost:3000", path, { accept: "*/*", "x-dealer-slug": "aamotorpdx", "x-platform-path": "/portal" }));
      expect(portal.status, path).toBe(200);
      expect(passedOn(portal)).toEqual(expect.not.arrayContaining(["x-dealer-slug", "x-platform-path"]));
      expect(unstable_doesMiddlewareMatch({ config, url: path }), path).toBe(true);
    }
  });
  test("strips a client-sent x-dealer-slug on a cron path", async () => {
    const res = await middleware(req("cron.vercel.example", "/api/cron/x", { accept: "*/*", "x-dealer-slug": "aamotorpdx" }));
    expect(passedOn(res)).toContain("accept");
    expect(passedOn(res)).not.toContain("x-dealer-slug");
  });
  test("exempts nothing else: unknown host still 404s on lookalike and other API paths", async () => {
    for (const path of ["/", "/api/cron", "/api/cronx/a", "/api/other", "/x/api/cron/a", "/api/cron/../leads"]) {
      expect((await middleware(req("evil.example.com", path))).status, path).toBe(404);
    }
  });
  describe("redirects from the dealer's old site", () => {
    const { redirects } = getDealer("aamotorpdx");
    const HOST = "aamotorpdx.localhost:3000";
    const OLD = { "/old-page": "/visit", "/Used-Cars/Index.aspx": "/", "/with-slash/": "/sell", "/About": "/about", "/Contact": "/contact/" };
    beforeEach(() => void Object.assign(redirects, OLD));
    afterEach(() => Object.keys(OLD).forEach((path) => delete redirects[path]));

    const target = async (path: string) => {
      const res = await middleware(req(HOST, path));
      return res.status === 301 ? res.headers.get("location") : res.status;
    };

    test("301-redirects a path listed in dealer.redirects", async () => {
      expect(await target("/old-page")).toBe(`http://${HOST}/visit`);
      expect(await target("/old-page?utm_source=x")).toBe(`http://${HOST}/visit`);
    });
    test("with and without a slash at the end, however the path is listed", async () => {
      expect(await target("/old-page/")).toBe(`http://${HOST}/visit`);
      expect(await target("/with-slash")).toBe(`http://${HOST}/sell`);
      expect(await target("/with-slash/")).toBe(`http://${HOST}/sell`);
    });
    test("in upper or lower case, however the path is listed", async () => {
      for (const path of ["/Used-Cars/Index.aspx", "/used-cars/index.aspx", "/USED-CARS/INDEX.ASPX/"]) {
        expect(await target(path), path).toBe(`http://${HOST}/`);
      }
      expect(await target("/OLD-PAGE")).toBe(`http://${HOST}/visit`);
    });
    test("an old path that differs from ours only in its letters doesn't go round in circles", async () => {
      expect(await target("/About")).toBe(`http://${HOST}/about`);
      expect(await target("/about")).toBe(200);
      // Next takes the slash away again, so a new address with one would come back here.
      expect(await target("/CONTACT")).toBe(`http://${HOST}/contact`);
      expect(await target("/contact")).toBe(200);
    });
    test("leaves paths that only start the same alone", async () => {
      expect(await target("/old-page-2")).toBe(200);
      expect(await target("/")).toBe(200);
    });
  });
});

describe("middleware on the platform host", () => {
  const req = (host: string, path = "/", headers: Record<string, string> = {}) =>
    new NextRequest(`https://${host}${path}`, { headers: { host, ...headers } });
  const forwarded = (res: Response, name: string) => res.headers.get(`x-middleware-request-${name}`);
  const HOST = "app.platform.example.com";
  const PRIVATE = ["/login", "/logout", "/portal", "/portal/leads/abc", "/portal/leads/abc/id-scan", "/admin", "/admin/dealers/aamotorpdx", "/api/health", "/api/webhooks/resend"];
  beforeEach(() => void vi.stubEnv("PLATFORM_SENDING_DOMAIN", "platform.example.com"));

  test("only the private pages exist, and / leads to the login", async () => {
    for (const path of PRIVATE) {
      const res = await middleware(req(HOST, `${path}?a=b`));
      expect(res.status, path).toBe(200);
      expect(forwarded(res, "x-platform-path")).toBe(`${path}?a=b`);
    }
    const start = await middleware(req(`${HOST.toUpperCase()}:443`));
    expect(start.status).toBe(307);
    expect(new URL(start.headers.get("location")!).pathname).toBe("/login");
    for (const path of ["/finance", "/cars/2020-honda-civic-000001", "/robots.txt", "/sitemap.xml", "/api/other", "/api/healthy", "/api/webhooks-x", "/portals", "/administrator", "/dealers/aamotorpdx/logo.svg"]) {
      expect((await middleware(req(HOST, path))).status, path).toBe(404);
    }
  });
  test("x-dealer-slug is always removed there", async () => {
    const res = await middleware(req(HOST, "/portal", { "x-dealer-slug": "aamotorpdx" }));
    expect(res.headers.get("x-middleware-override-headers") ?? "").not.toContain("x-dealer-slug");
  });
  test("portal routes 404 on dealer domain", async () => {
    for (const host of ["aamotorpdx.com", "www.aamotorpdx.com", "aamotorpdx.localhost:3000"]) {
      for (const path of PRIVATE) expect((await middleware(req(host, path))).status, host + path).toBe(404);
    }
  });
  test("a client can't claim to be on the platform host", async () => {
    for (const [host, path] of [["aamotorpdx.com", "/"], ["cron.example.com", "/api/cron/x"]]) {
      const res = await middleware(req(host, path, { accept: "*/*", "x-platform-path": "/portal" }));
      expect(passedOn(res), host).toContain("accept");
      expect(passedOn(res), host).not.toContain("x-platform-path");
    }
  });
  test("unknown hosts and lookalikes get a 404", async () => {
    for (const host of ["platform.example.com", "app.example.com", "www.app.platform.example.com", "app.platform.example.com.evil.example", "evilapp.platform.example.com"]) {
      expect((await middleware(req(host, "/portal"))).status, host).toBe(404);
    }
  });
  test("without a platform domain there is no platform host", () => {
    vi.stubEnv("PLATFORM_SENDING_DOMAIN", "");
    for (const host of [HOST, "app.", "app.undefined", ""]) expect(isPlatformHost(host), host).toBe(false);
  });
  test("app.localhost works in development and in the e2e run, never in production", () => {
    expect(isPlatformHost("app.localhost:3000")).toBe(true);
    vi.stubEnv("NODE_ENV", "production");
    expect(isPlatformHost("app.localhost:3000")).toBe(false);
    vi.stubEnv("E2E_BUILD", "1");
    expect(isPlatformHost("app.localhost:3000")).toBe(true);
    vi.stubEnv("VERCEL", "1");
    expect(isPlatformHost("app.localhost:3000")).toBe(false);
  });
});
