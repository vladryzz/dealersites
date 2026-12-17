import { NextRequest } from "next/server";
import { beforeAll, describe, expect, test, vi } from "vitest";
import { hasStrictPolicy, OTHER_PATHS } from "@/csp";
import { middleware } from "@/middleware";
import { resetDb } from "./helpers/db";

beforeAll(() => resetDb()); // the middleware asks whether the dealer is paused

const SITE = "http://aamotorpdx.localhost:3000";
const ask = (url: string, headers: Record<string, string> = {}) => middleware(new NextRequest(url, { headers: { host: new URL(url).host, ...headers } }));
const CSP = "content-security-policy";

describe("which pages have the strict policy", () => {
  // next.config.ts gives the short one to these.
  const other = new RegExp(`^${OTHER_PATHS.replace("/:path(", "/(")}$`);
  test.each(["/finance", "/finance/", "/portal", "/portal/leads/x", "/admin", "/admin/dealers/aamotorpdx", "/login", "/login/code"])("%s", (path) => {
    expect([hasStrictPolicy(path), other.test(path)]).toEqual([true, false]);
  });
  test.each(["/", "/inventory", "/financed", "/about/finance", "/administer", "/api/health"])("not %s", (path) => {
    expect([hasStrictPolicy(path), other.test(path)]).toEqual([false, true]);
  });
});

test("the nonce is new each time, and the visitor can't choose it", async () => {
  const policies = await Promise.all([1, 2].map(() => ask(`${SITE}/finance`, { [CSP]: "script-src 'nonce-chosen'" })));
  const [first, second] = policies.map((response) => response.headers.get(CSP)!);
  expect(first).toMatch(/script-src 'self' 'nonce-[\w+/=]{48}' 'strict-dynamic'/);
  expect(first).not.toContain("chosen");
  expect(second).not.toBe(first);
  // Next reads it from here.
  expect(policies[0].headers.get(`x-middleware-request-${CSP}`)).toBe(first);
  const elsewhere = await ask(`${SITE}/about`, { [CSP]: "script-src 'nonce-chosen'" });
  expect(elsewhere.headers.get(CSP)).toBeNull();
  expect(elsewhere.headers.get(`x-middleware-request-${CSP}`)).toBeNull();
});

test("the ID scan keeps its own policy", async () => {
  vi.stubEnv("PLATFORM_SENDING_DOMAIN", "");
  const policyOf = async (path: string) => (await ask(`http://app.localhost:3000${path}`)).headers.get(CSP);
  expect(await policyOf("/portal/leads/abc")).toContain("strict-dynamic");
  expect(await policyOf("/portal/leads/abc/id-scan")).toBeNull();
  expect(await policyOf("/portal/leads/id-scan")).toContain("strict-dynamic");
  vi.unstubAllEnvs();
});

test("a link from the form to another page loads that page anew, so it gets its own policy", async () => {
  const from = async (referer: string, path = "/inventory/a-car", dest = "empty") =>
    (await ask(`${SITE}${path}`, { "sec-fetch-dest": dest, referer })).text();
  for (const form of [`${SITE}/finance`, `${SITE}/finance/`, `${SITE}/finance?car=a-car`]) {
    expect(await from(form)).toBe("Load this page");
    expect(await from(form, "/")).toBe("Load this page");
    expect(await from(form, "/inventory/a-car", "document")).toBe("");
  }
  expect(await from(`${SITE}/about`)).toBe("");
  expect(await from("nonsense")).toBe("");
  // The form asks for a new token when it was open for long.
  expect(await from(`${SITE}/finance`, "/api/form-token")).toBe("");
  // Sending the form isn't a visit.
  const post = await middleware(new NextRequest(`${SITE}/finance`, { method: "POST", headers: { host: "aamotorpdx.localhost:3000", "sec-fetch-dest": "empty", referer: `${SITE}/finance` } }));
  expect(await post.text()).toBe("");
});

test("the form's own policy lets nothing load from elsewhere", async () => {
  const policy = (await ask(`${SITE}/finance`)).headers.get(CSP);
  expect(policy).toContain("img-src 'self' data: blob:;");
  expect(policy).not.toContain("https:");
});

test("a link to the form gets no page data, so the browser loads the form anew", async () => {
  const soft = await ask(`${SITE}/finance`, { "sec-fetch-dest": "empty", rsc: "1" });
  expect(soft.headers.get("content-type")).not.toContain("x-component");
  expect(await soft.text()).toBe("Load this page");
  expect(await (await ask(`${SITE}/finance`, { "sec-fetch-dest": "document" })).text()).toBe("");
  expect(await (await ask(`${SITE}/inventory`, { "sec-fetch-dest": "empty" })).text()).toBe("");
});
