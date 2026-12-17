import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { NextRequest } from "next/server";
import { DealerConfigSchema } from "@/dealers/schema";
import { allDealers, getDealer, resolveDealer } from "@/dealers";
import { isPlatformHost } from "@/auth/platform";
import { middleware } from "@/middleware";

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
  test("a fully filled config passes in production", () => {
    vi.stubEnv("NODE_ENV", "production");
    const d = structuredClone(dealer());
    d.dealercenter = { companyId: "123", leadEmail: "leads@example.com", feedPath: "feeds/a.csv", fieldMap: { vin: "VIN" } };
    d.notifyEmails = ["owner@example.com"];
    expect(() => DealerConfigSchema.parse(d)).not.toThrow();
  });
});

/** The headers the page gets. Without this list Next passes on everything the client sent, so it must be there. */
const passedOn = (res: Response) => res.headers.get("x-middleware-override-headers")?.split(",");

describe("middleware", () => {
  const req = (host: string, path = "/", headers: Record<string, string> = {}) =>
    new NextRequest(`http://${host}${path}`, { headers: { host, ...headers } });
  const forwarded = (res: Response, name: string) => res.headers.get(`x-middleware-request-${name}`);

  test("sets x-dealer-slug for a known host", () => {
    const res = middleware(req("aamotorpdx.localhost:3000"));
    expect(res.status).toBe(200);
    expect(forwarded(res, "x-dealer-slug")).toBe("aamotorpdx");
  });
  test("returns 404 for an unknown host", () => {
    expect(middleware(req("evil.example.com")).status).toBe(404);
  });
  test("overwrites a client-sent x-dealer-slug", () => {
    const res = middleware(req("aamotorpdx.localhost:3000", "/", { "x-dealer-slug": "other" }));
    expect(forwarded(res, "x-dealer-slug")).toBe("aamotorpdx");
  });
  test("a client-sent x-dealer-slug does not rescue an unknown host", () => {
    const res = middleware(req("evil.example.com", "/", { "x-dealer-slug": "aamotorpdx" }));
    expect(res.status).toBe(404);
  });
  test("exempts /api/cron/* from host resolution, even on an unknown host", () => {
    const res = middleware(req("cron.vercel.example", "/api/cron/import-inventory"));
    expect(res.status).toBe(200);
    expect(forwarded(res, "x-dealer-slug")).toBeNull();
  });
  test("strips a client-sent x-dealer-slug on a cron path", () => {
    const res = middleware(req("cron.vercel.example", "/api/cron/x", { accept: "*/*", "x-dealer-slug": "aamotorpdx" }));
    expect(passedOn(res)).toContain("accept");
    expect(passedOn(res)).not.toContain("x-dealer-slug");
  });
  test("exempts nothing else: unknown host still 404s on lookalike and other API paths", () => {
    for (const path of ["/", "/api/cron", "/api/cronx/a", "/api/other", "/x/api/cron/a", "/api/cron/../leads"]) {
      expect(middleware(req("evil.example.com", path)).status, path).toBe(404);
    }
  });
  test("301-redirects a path listed in dealer.redirects", () => {
    const d = getDealer("aamotorpdx");
    d.redirects["/old-page"] = "/inventory";
    try {
      const res = middleware(req("aamotorpdx.localhost:3000", "/old-page"));
      expect(res.status).toBe(301);
      expect(res.headers.get("location")).toBe("http://aamotorpdx.localhost:3000/inventory");
    } finally {
      delete d.redirects["/old-page"];
    }
  });
});

describe("middleware on the platform host", () => {
  const req = (host: string, path = "/", headers: Record<string, string> = {}) =>
    new NextRequest(`https://${host}${path}`, { headers: { host, ...headers } });
  const forwarded = (res: Response, name: string) => res.headers.get(`x-middleware-request-${name}`);
  const HOST = "app.platform.example.com";
  const PRIVATE = ["/login", "/logout", "/portal", "/portal/leads/abc", "/portal/leads/abc/id-scan", "/admin", "/admin/dealers/aamotorpdx", "/api/health", "/api/webhooks/resend"];
  beforeEach(() => void vi.stubEnv("PLATFORM_SENDING_DOMAIN", "platform.example.com"));

  test("only the private pages exist, and / leads to the login", () => {
    for (const path of PRIVATE) {
      const res = middleware(req(HOST, `${path}?a=b`));
      expect(res.status, path).toBe(200);
      expect(forwarded(res, "x-platform-path")).toBe(`${path}?a=b`);
    }
    const start = middleware(req(`${HOST.toUpperCase()}:443`));
    expect(start.status).toBe(307);
    expect(new URL(start.headers.get("location")!).pathname).toBe("/login");
    for (const path of ["/finance", "/cars/2020-honda-civic-000001", "/robots.txt", "/sitemap.xml", "/api/other", "/api/healthy", "/api/webhooks-x", "/portals", "/administrator", "/dealers/aamotorpdx/logo.svg"]) {
      expect(middleware(req(HOST, path)).status, path).toBe(404);
    }
  });
  test("x-dealer-slug is always removed there", () => {
    const res = middleware(req(HOST, "/portal", { "x-dealer-slug": "aamotorpdx" }));
    expect(res.headers.get("x-middleware-override-headers") ?? "").not.toContain("x-dealer-slug");
  });
  test("portal routes 404 on dealer domain", () => {
    for (const host of ["aamotorpdx.com", "www.aamotorpdx.com", "aamotorpdx.localhost:3000"]) {
      for (const path of PRIVATE) expect(middleware(req(host, path)).status, host + path).toBe(404);
    }
  });
  test("a client can't claim to be on the platform host", () => {
    for (const [host, path] of [["aamotorpdx.com", "/"], ["cron.example.com", "/api/cron/x"]]) {
      const res = middleware(req(host, path, { accept: "*/*", "x-platform-path": "/portal" }));
      expect(passedOn(res), host).toContain("accept");
      expect(passedOn(res), host).not.toContain("x-platform-path");
    }
  });
  test("unknown hosts and lookalikes get a 404", () => {
    for (const host of ["platform.example.com", "app.example.com", "www.app.platform.example.com", "app.platform.example.com.evil.example", "evilapp.platform.example.com"]) {
      expect(middleware(req(host, "/portal")).status, host).toBe(404);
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
