import { afterAll, afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { prisma } from "@/db/client";
import type { User } from "@/generated/prisma/client";
import { resetDb } from "./helpers/db";
import { fakeRequest, nextHeaders, outcome } from "./helpers/request";

const compared = vi.hoisted(() => vi.fn());
vi.mock("next/headers", () => nextHeaders());
vi.mock("bcryptjs", async (original) => {
  const bcrypt = await original<typeof import("bcryptjs")>();
  // Really compared, but each pair only once: one takes a quarter of a second.
  const known = new Map<string, Promise<boolean>>();
  const compare = (password: string, hash: string) => {
    compared(hash);
    const pair = `${password} ${hash}`;
    return known.get(pair) ?? known.set(pair, bcrypt.compare(password, hash)).get(pair);
  };
  return { ...bcrypt, compare, default: { ...bcrypt, compare } };
});

const { canSeeDealer, currentUser, dealerScope, login, logout, requireUser } = await import("@/auth/session");
const { passwordProblem } = await import("@/auth/password");
const { safeReturnPath } = await import("@/auth/return-path");
const { saveUser } = await import("@/auth/users");
const { signIn } = await import("@/auth/sign-in");
const { ATTEMPT_LIMITS, WINDOW_MS } = await import("@/auth/limit");
const { POST: logoutRoute } = await import("@/app/(platform)/logout/route");

const DEALER = { email: "pat@dealer.example", password: "quiet-harbor-52", role: "DEALER" as const, dealerSlug: "aamotorpdx" };
const OWNER = { email: "sam@owner.example", password: "amber-lantern-31", role: "OWNER" as const };
const PORTAL_LEAD = "/portal/leads/lead-1";

const from = (address: string, path = "/login") => fakeRequest.open(path, { "x-forwarded-for": address });
const tryTo = async (email: string, password: string) => {
  const result = await login(email, password);
  return result.ok ? "in" : result.blocked ? "blocked" : "wrong";
};
async function failTimes(times: number, email = DEALER.email) {
  for (let i = 0; i < times; i++) expect(await tryTo(email, "wrong-password-1")).toBe("wrong");
}
const form = (fields: Record<string, string>) => {
  const data = new FormData();
  for (const [name, value] of Object.entries(fields)) data.set(name, value);
  return data;
};

/** The dealer as saved the first time: hashing a password for every test takes long. */
let savedDealer: User | undefined;
beforeEach(async () => {
  await resetDb();
  fakeRequest.reset();
  compared.mockClear();
  vi.stubEnv("SESSION_SECRET", "a secret for these tests only, 1234567890");
  if (savedDealer) await prisma.user.create({ data: savedDealer });
  else expect(await saveUser(DEALER)).toMatchObject({ ok: true, isNew: true });
  savedDealer = await prisma.user.findUniqueOrThrow({ where: { email: DEALER.email } });
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
});
afterAll(() => prisma.$disconnect());

describe("login", () => {
  test("the right password signs in, whatever the case and spaces of the email", async () => {
    expect(await currentUser()).toBeNull();
    expect(await tryTo("  PAT@Dealer.Example ", DEALER.password)).toBe("in");
    expect(await currentUser()).toEqual({ id: expect.any(String), email: DEALER.email, role: "DEALER", dealerSlug: "aamotorpdx" });
  });

  test("wrong password fails", async () => {
    expect(await tryTo(DEALER.email, "quiet-harbor-53")).toBe("wrong");
    expect(fakeRequest.cookies.size).toBe(0);
    expect(await currentUser()).toBeNull();
  });

  test("an unknown email gets the same answer as a wrong password, after the same work", async () => {
    const answers = [];
    for (const email of [DEALER.email, "nobody@dealer.example", "not an email\0", ""]) {
      answers.push(await signIn({}, form({ email, password: "wrong-password-1", next: "" })));
    }
    expect(new Set(answers.map((answer) => answer.error)).size).toBe(1);
    expect(compared).toHaveBeenCalledTimes(4);
    const costs = compared.mock.calls.map(([hash]) => hash.slice(0, 7));
    expect(new Set(costs)).toEqual(new Set(["$2b$12$"]));
  });

  test("a password beyond bcrypt's 72 bytes is refused instead of being cut", async () => {
    const long = "é".repeat(36); // 72 bytes
    await saveUser({ ...DEALER, password: long });
    expect(await tryTo(DEALER.email, `${long}x`)).toBe("wrong");
    expect(await tryTo(DEALER.email, long)).toBe("in");
    expect(passwordProblem(`${long}x`)).toMatch(/long/);
    expect(passwordProblem("elevenchars")).toMatch(/12/);
    expect(passwordProblem("twelve chars")).toBeNull();
  });

  test("the cookies are host-only, httpOnly and Lax, secure in production, and hold no personal data", async () => {
    for (const [mode, secure] of [["development", false], ["production", true]] as const) {
      vi.stubEnv("NODE_ENV", mode);
      fakeRequest.cookies.clear();
      expect(await tryTo(DEALER.email, DEALER.password)).toBe("in");
      expect(fakeRequest.cookies.size).toBe(2);
      for (const [name, { value, options }] of fakeRequest.cookies) {
        expect(options).toMatchObject({ httpOnly: true, secure, sameSite: "lax", path: "/" });
        expect(options).not.toHaveProperty("domain");
        expect(name.startsWith("__Host-")).toBe(secure);
        expect(value + Buffer.from(value, "base64url").toString("latin1")).not.toMatch(/pat@|dealer\.example|aamotorpdx|\$2b/i);
      }
    }
    expect([...fakeRequest.cookies.values()].map(({ options }) => options.maxAge)).toContain(8 * 60 * 60);
  });

  test("a session ends after 8 hours even if the browser keeps the cookie", async () => {
    await login(DEALER.email, DEALER.password);
    const start = Date.now();
    vi.useFakeTimers({ toFake: ["Date"], now: start + 7.9 * 60 * 60 * 1000 });
    expect(await currentUser()).not.toBeNull();
    vi.setSystemTime(start + 8.1 * 60 * 60 * 1000);
    expect(await currentUser()).toBeNull();
  });

  test("the cookie that marks a known browser is no session", async () => {
    await login(DEALER.email, DEALER.password);
    const browser = fakeRequest.cookies.get("browser")!;
    fakeRequest.cookies.set("session", browser);
    expect(await currentUser()).toBeNull();
  });

  test("a missing or short SESSION_SECRET is an error in production", async () => {
    vi.stubEnv("NODE_ENV", "production");
    for (const secret of ["", "too-short"]) {
      vi.stubEnv("SESSION_SECRET", secret);
      await expect(currentUser()).rejects.toThrow(/SESSION_SECRET/);
      await expect(login(DEALER.email, DEALER.password)).rejects.toThrow(/SESSION_SECRET/);
    }
  });
});

describe("login limits", () => {
  test("stop guessing at one account from one address, also with the right password, and only for a while", async () => {
    await failTimes(ATTEMPT_LIMITS.accountAndAddress);
    expect(await tryTo(DEALER.email, "wrong-password-1")).toBe("blocked");
    expect(await tryTo(` ${DEALER.email.toUpperCase()}`, DEALER.password)).toBe("blocked");
    expect(compared).toHaveBeenCalledTimes(ATTEMPT_LIMITS.accountAndAddress);
    // Trying while blocked doesn't make it last longer.
    vi.useFakeTimers({ toFake: ["Date"], now: Date.now() + WINDOW_MS + 1000 });
    expect(await tryTo(DEALER.email, DEALER.password)).toBe("in");
  });

  test("an account that doesn't exist is limited the same way", async () => {
    await failTimes(ATTEMPT_LIMITS.accountAndAddress, "nobody@dealer.example");
    expect(await tryTo("nobody@dealer.example", "wrong-password-1")).toBe("blocked");
  });

  test("a stranger elsewhere can't lock the dealer out, however often they try", async () => {
    from("198.51.100.7");
    await failTimes(ATTEMPT_LIMITS.accountAndAddress);
    for (let i = 0; i < 60; i++) expect(await tryTo(DEALER.email, "wrong-password-1")).toBe("blocked");
    from("203.0.113.10");
    expect(await tryTo(DEALER.email, DEALER.password)).toBe("in");
  });

  test("one address can't go through many accounts", async () => {
    for (let i = 0; i < ATTEMPT_LIMITS.address; i++) expect(await tryTo(`user${i}@dealer.example`, "wrong-password-1")).toBe("wrong");
    expect(await tryTo("another@dealer.example", "wrong-password-1")).toBe("blocked");
    from("203.0.113.99");
    expect(await tryTo("another@dealer.example", "wrong-password-1")).toBe("wrong");
  });

  test("many addresses together are limited too, but a browser the dealer used before still gets in", async () => {
    expect(await tryTo(DEALER.email, DEALER.password)).toBe("in");
    await logout();
    const ownBrowser = new Map(fakeRequest.cookies);
    expect([...ownBrowser.keys()]).toEqual(["browser"]);

    fakeRequest.cookies.clear();
    for (let i = 0; i < ATTEMPT_LIMITS.account; i++) {
      from(`198.51.100.${i}`);
      expect(await tryTo(DEALER.email, "wrong-password-1")).toBe("wrong");
    }
    from("198.51.100.200");
    expect(await tryTo(DEALER.email, DEALER.password)).toBe("blocked");

    for (const [name, cookie] of ownBrowser) fakeRequest.cookies.set(name, cookie);
    expect(await tryTo(DEALER.email, DEALER.password)).toBe("in");
  });

  test("a known browser is limited as well, and is known for its own account only", async () => {
    await saveUser(OWNER);
    await login(OWNER.email, OWNER.password);
    await failTimes(ATTEMPT_LIMITS.accountAndAddress); // the owner's browser, guessing at the dealer's account
    expect(await tryTo(DEALER.email, DEALER.password)).toBe("blocked");
    await failTimes(ATTEMPT_LIMITS.knownBrowser, OWNER.email);
    expect(await tryTo(OWNER.email, OWNER.password)).toBe("blocked");
  });

  test("all addresses of one IPv6 network count as one", async () => {
    for (let i = 0; i < ATTEMPT_LIMITS.accountAndAddress; i++) {
      from(`2001:db8:1:2:${i + 1}::${i}`);
      await failTimes(1);
    }
    from("2001:db8:1:2:ffff::1");
    expect(await tryTo(DEALER.email, DEALER.password)).toBe("blocked");
    from("2001:db8:1:3::1");
    expect(await tryTo(DEALER.email, DEALER.password)).toBe("in");
  });

  test("simultaneous guesses don't get past the limit", async () => {
    // The local Prisma server takes ten connections at most.
    const results = await Promise.all(Array.from({ length: 8 }, () => tryTo(DEALER.email, "wrong-password-1")));
    expect(results.filter((result) => result === "wrong")).toHaveLength(ATTEMPT_LIMITS.accountAndAddress);
  });

  test("a success clears the dealer's own mistakes, and no email or address is stored readably", async () => {
    await failTimes(ATTEMPT_LIMITS.accountAndAddress - 1);
    const rows = JSON.stringify(await prisma.loginAttempt.findMany());
    expect(rows).not.toMatch(/pat@|dealer\.example|203\.0\.113/);
    expect(await tryTo(DEALER.email, DEALER.password)).toBe("in");
    expect(await prisma.loginAttempt.count()).toBe(0);
  });

  test("the form says how long to wait", async () => {
    await failTimes(ATTEMPT_LIMITS.accountAndAddress);
    const answer = await signIn({}, form({ email: DEALER.email, password: DEALER.password }));
    expect(answer.error).toMatch(/15 minutes/);
  });
});

describe("sessions", () => {
  const update = (data: object) => prisma.user.update({ where: { email: DEALER.email }, data });
  beforeEach(() => login(DEALER.email, DEALER.password));

  test("a removed user is out at once", async () => {
    await prisma.user.delete({ where: { email: DEALER.email } });
    expect(await currentUser()).toBeNull();
    expect(await outcome(() => requireUser())).toBe("/login?next=%2Fportal");
  });

  test("a changed password ends the session at once", async () => {
    await saveUser({ ...DEALER, password: "another-harbor-77" });
    expect(await currentUser()).toBeNull();
  });

  test("a changed role or dealership counts at once", async () => {
    await update({ role: "OWNER", dealerSlug: null });
    expect(await outcome(() => requireUser("OWNER"))).toBeNull();
    await update({ role: "DEALER", dealerSlug: "other" });
    expect(await outcome(() => requireUser("OWNER"))).toBe(404);
    expect(canSeeDealer((await currentUser())!, "aamotorpdx")).toBe(false);
  });

  test("logout ends it, only by POST and only from our own pages", async () => {
    const post = (headers: Record<string, string>) =>
      logoutRoute(new Request("https://app.platform.example.com/logout", { method: "POST", headers: { host: "app.platform.example.com", ...headers } }));
    expect((await post({ origin: "https://evil.example" })).status).toBe(403);
    expect((await post({})).status).toBe(403);
    expect(await currentUser()).not.toBeNull();
    const response = await post({ origin: "https://app.platform.example.com" });
    expect(response.status).toBe(303);
    expect(response.headers.get("location")).toBe("/login");
    expect(await currentUser()).toBeNull();
    expect(Object.keys(await import("@/app/(platform)/logout/route"))).not.toContain("GET");
  });
});

describe("access", () => {
  test("without a session requireUser goes to the login and remembers the page", async () => {
    fakeRequest.open(PORTAL_LEAD);
    expect(await outcome(() => requireUser())).toBe(`/login?next=${encodeURIComponent(PORTAL_LEAD)}`);
  });

  test("a DEALER gets a 404 where an OWNER is needed", async () => {
    await login(DEALER.email, DEALER.password);
    expect(await outcome(() => requireUser("OWNER"))).toBe(404);
    expect(await outcome(() => requireUser())).toBeNull();
  });

  test("away from the platform host there is no user and no login", async () => {
    await login(DEALER.email, DEALER.password);
    fakeRequest.headers = new Headers({ "x-dealer-slug": "aamotorpdx" });
    expect(await currentUser()).toBeNull();
    expect(await outcome(() => requireUser())).toBe(404);
    expect(await outcome(() => signIn({}, form({ email: DEALER.email, password: DEALER.password })))).toBe(404);
  });

  test("canSeeDealer and dealerScope: an owner sees all, a dealer their own, a dealer without one nothing", () => {
    const user = (role: "OWNER" | "DEALER", dealerSlug: string | null) => ({ id: "u", email: "e", role, dealerSlug });
    expect(canSeeDealer(user("OWNER", null), "aamotorpdx")).toBe(true);
    expect(canSeeDealer(user("DEALER", "aamotorpdx"), "aamotorpdx")).toBe(true);
    expect(canSeeDealer(user("DEALER", "other"), "aamotorpdx")).toBe(false);
    expect(canSeeDealer(user("DEALER", null), "aamotorpdx")).toBe(false);
    expect(dealerScope(user("OWNER", null))).toEqual({});
    expect(dealerScope(user("DEALER", "other"))).toEqual({ dealerSlug: "other" });
    expect(dealerScope(user("DEALER", null)).dealerSlug).toBe("");
  });
});

describe("after login", () => {
  const signedInTo = (fields: Record<string, string>) => outcome(() => signIn({}, form(fields)));

  test("back to the lead that was asked for, or the start page of the role", async () => {
    await saveUser(OWNER);
    expect(await signedInTo({ ...DEALER, next: PORTAL_LEAD })).toBe(PORTAL_LEAD);
    expect(await signedInTo({ ...DEALER, next: "/admin" })).toBe("/portal");
    expect(await signedInTo({ ...DEALER, next: "" })).toBe("/portal");
    expect(await signedInTo({ ...OWNER, next: "" })).toBe("/admin");
    expect(await signedInTo({ ...OWNER, next: "/admin/dealers/aamotorpdx?before=abc" })).toBe("/admin/dealers/aamotorpdx?before=abc");
  });

  test.each([
    "https://evil.example/portal", "//evil.example", "/\\evil.example", "\\\\evil.example", "/portal/../../evil", "/portal//evil.example",
    "javascript:alert(1)", "/portal\n//evil.example", "/portal@evil.example", "/portalevil", "/login", "/logout", "/%2f%2fevil.example", " /portal/x",
    "/portal/%2e%2e", undefined, 7,
  ])("never to %j", (next) => expect(safeReturnPath(next, "DEALER")).toBe("/portal"));
});

describe("saveUser", () => {
  test("a dealer needs an existing dealership, an owner has none, and passwords have a minimum length", async () => {
    const attempt = async (user: Parameters<typeof saveUser>[0]) => {
      const result = await saveUser(user);
      return result.ok ? "saved" : result.problem;
    };
    expect(await attempt({ email: "a@b.example", password: OWNER.password, role: "DEALER" })).toMatch(/dealer/i);
    expect(await attempt({ email: "a@b.example", password: OWNER.password, role: "DEALER", dealerSlug: "nope" })).toMatch(/nope/);
    expect(await attempt({ ...OWNER, dealerSlug: "aamotorpdx" })).toMatch(/owner/i);
    expect(await attempt({ ...OWNER, password: "short" })).toMatch(/12/);
    expect(await attempt({ ...OWNER, email: "no email" })).toMatch(/email/i);
    expect(await attempt({ email: "a@b.example", password: OWNER.password })).toMatch(/role/i);
    expect(await prisma.user.count()).toBe(1);
    expect(await attempt(OWNER)).toBe("saved");
  });

  test("for an existing user it only resets the password, and refuses to change who they are", async () => {
    const before = await prisma.user.findUniqueOrThrow({ where: { email: DEALER.email } });
    expect(await saveUser({ email: " Pat@Dealer.example", password: "another-harbor-77" })).toEqual({ ok: true, isNew: false, role: "DEALER", dealerSlug: "aamotorpdx" });
    const after = await prisma.user.findUniqueOrThrow({ where: { email: DEALER.email } });
    expect(after).toEqual({ ...before, passwordHash: expect.not.stringContaining(before.passwordHash) });
    expect(await saveUser({ email: DEALER.email, password: OWNER.password, role: "OWNER" })).toMatchObject({ ok: false });
  });
});
