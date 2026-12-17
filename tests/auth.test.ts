import { afterAll, afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { prisma } from "@/db/client";
import type { User } from "@/generated/prisma/client";
import { TEST_KEY } from "./helpers/credit";
import { resetDb } from "./helpers/db";
import { consoleOf, fakeRequest, nextHeaders, outcome } from "./helpers/request";
import type { SetupState } from "@/auth/sign-in";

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
const { enterPortal, setUpApp, signIn, signInWithCode } = await import("@/auth/sign-in");
const { confirmSetup, enterCode, finishSetup, loginStage } = await import("@/auth/second-step");
const { signInFully } = await import("./helpers/login");
const { currentCode, giveApp } = await import("./helpers/authenticator");
const { ATTEMPT_LIMITS, CODE_LIMITS, startAttempt, WINDOW_MS } = await import("@/auth/limit");
const { default: LoginPage } = await import("@/app/(platform)/login/page");
const { default: CodePage } = await import("@/app/(platform)/login/code/page");
const { default: SetupPage } = await import("@/app/(platform)/login/setup/page");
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
/** Failed attempts at the dealer's account, each from an address of its own. Through the login they would take long. */
async function failedElsewhere(count: number) {
  await startAttempt({ email: DEALER.email, address: "198.51.100.1" });
  const { accountKey, at } = await prisma.loginAttempt.findFirstOrThrow({ orderBy: { at: "desc" } });
  await prisma.loginAttempt.createMany({ data: Array.from({ length: count - 1 }, (_, i) => ({ accountKey, addressKey: `elsewhere-${i}`, at })) });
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
    expect(await currentUser()).toBeNull(); // the second step is still to come
    expect(await signInFully("  PAT@Dealer.Example ", DEALER.password)).toBe(true);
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
      vi.stubEnv("PII_ENCRYPTION_KEY", TEST_KEY);
      expect(await tryTo(DEALER.email, DEALER.password)).toBe("in");
      expect([...fakeRequest.cookies.keys()]).toEqual([secure ? "__Host-login" : "login"]);
      const half = [...fakeRequest.cookies];
      expect(await signInFully(DEALER.email, DEALER.password)).toBe(true);
      expect(fakeRequest.cookies.size).toBe(2);
      for (const [name, cookie] of half) fakeRequest.cookies.set(name, cookie);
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
    await signInFully(DEALER.email, DEALER.password);
    const start = Date.now();
    vi.useFakeTimers({ toFake: ["Date"], now: start + 7.9 * 60 * 60 * 1000 });
    expect(await currentUser()).not.toBeNull();
    vi.setSystemTime(start + 8.1 * 60 * 60 * 1000);
    expect(await currentUser()).toBeNull();
  });

  test("the cookie that marks a known browser is no session", async () => {
    await signInFully(DEALER.email, DEALER.password);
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
    expect(await signInFully(DEALER.email, DEALER.password)).toBe(true);
    await logout();
    const ownBrowser = new Map(fakeRequest.cookies);
    expect([...ownBrowser.keys()]).toEqual(["browser"]);

    fakeRequest.cookies.clear();
    expect(ATTEMPT_LIMITS.account).toBe(500);
    await failedElsewhere(499);
    expect(await startAttempt({ email: DEALER.email, address: "198.51.110.1" })).toBe(true);
    expect(await startAttempt({ email: DEALER.email, address: "198.51.110.2" })).toBe(false);
    from("198.51.110.200");
    expect(await tryTo(DEALER.email, DEALER.password)).toBe("blocked");

    for (const [name, cookie] of ownBrowser) fakeRequest.cookies.set(name, cookie);
    expect(await tryTo(DEALER.email, DEALER.password)).toBe("in");
  });

  test("a known browser is limited as well, and is known for its own account only", async () => {
    await saveUser(OWNER);
    await signInFully(OWNER.email, OWNER.password);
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

  test("ten addresses that use up their own limits don't keep a new browser out", { timeout: 30_000 }, async () => {
    for (let i = 0; i < 10; i++) {
      for (let j = 0; j <= ATTEMPT_LIMITS.accountAndAddress; j++) await startAttempt({ email: DEALER.email, address: `198.51.100.${i}` });
    }
    expect(await prisma.loginAttempt.count()).toBe(50);
    expect(await tryTo(DEALER.email, DEALER.password)).toBe("in");
  });

  test("neither does one customer with a whole /48 of IPv6 addresses", { timeout: 30_000 }, async () => {
    const tries: boolean[] = [];
    for (let i = 0; i < 30; i++) tries.push(await startAttempt({ email: DEALER.email, address: `2001:db8:1:${i.toString(16)}::1` }));
    expect(tries.filter(Boolean)).toHaveLength(ATTEMPT_LIMITS.accountAndNetwork);
    from("2001:db8:2::1"); // the neighbor
    expect(await tryTo(DEALER.email, DEALER.password)).toBe("in");

    // Nor can it go through many accounts.
    let accounts = 0;
    for (let i = 0; i < 90; i++) if (await startAttempt({ email: `user${i}@dealer.example`, address: `2001:db8:1:${i.toString(16)}::1` })) accounts++;
    expect(accounts).toBe(ATTEMPT_LIMITS.network - ATTEMPT_LIMITS.accountAndNetwork);
  });

  test("on Vercel the address comes from Vercel's own header, whatever else is sent", async () => {
    vi.stubEnv("VERCEL", "1");
    for (let i = 0; i < ATTEMPT_LIMITS.accountAndAddress; i++) {
      fakeRequest.open("/login", { "x-vercel-forwarded-for": "198.51.100.7", "x-forwarded-for": `203.0.113.${i}` });
      await failTimes(1);
    }
    fakeRequest.open("/login", { "x-vercel-forwarded-for": "198.51.100.7", "x-forwarded-for": "203.0.113.99" });
    expect(await tryTo(DEALER.email, DEALER.password)).toBe("blocked");
    fakeRequest.open("/login", { "x-vercel-forwarded-for": "198.51.100.8", "x-forwarded-for": "203.0.113.99" });
    expect(await tryTo(DEALER.email, DEALER.password)).toBe("in");
  });

  test("without an address strangers don't share a limit, the account's limit holds, and a code is logged", { timeout: 30_000 }, async () => {
    for (const address of ["", "not an address"]) {
      await prisma.loginAttempt.deleteMany();
      from(address);
      const output = await consoleOf(async () => {
        await failTimes(ATTEMPT_LIMITS.accountAndAddress + 1);
        for (let i = 0; i < ATTEMPT_LIMITS.address; i++) await tryTo(`user${i}@dealer.example`, "wrong-password-1");
        expect(await tryTo("another@dealer.example", "wrong-password-1")).toBe("wrong");
      });
      expect(output).toContain("no_address");
      expect(output).not.toMatch(/dealer\.example|not an address/);
    }
    await failedElsewhere(ATTEMPT_LIMITS.account);
    await consoleOf(async () => expect(await tryTo(DEALER.email, DEALER.password)).toBe("blocked"));
  });

  test("of guesses that arrive together each one counts the others", async () => {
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
  beforeEach(() => signInFully(DEALER.email, DEALER.password));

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

describe("logout", () => {
  const session = "session";
  test("ends the session on the server: a copied cookie is dead, on every device, and nobody else is signed out", async () => {
    await saveUser(OWNER);
    await signInFully(OWNER.email, OWNER.password);
    const owner = fakeRequest.cookies.get(session)!;
    await signInFully(DEALER.email, DEALER.password);
    const copy = fakeRequest.cookies.get(session)!;
    await signInFully(DEALER.email, DEALER.password); // another device
    await logout();
    expect(fakeRequest.cookies.has(session)).toBe(false);
    fakeRequest.cookies.set(session, copy);
    expect(await currentUser()).toBeNull();
    fakeRequest.cookies.set(session, owner);
    expect(await currentUser()).toMatchObject({ role: "OWNER" });
    fakeRequest.cookies.delete(session);
    expect(await signInFully(DEALER.email, DEALER.password)).toBe(true);
    expect(await currentUser()).toMatchObject({ role: "DEALER" });
  });

  test("a dead cookie can't sign anybody out", async () => {
    await signInFully(DEALER.email, DEALER.password);
    const copy = fakeRequest.cookies.get(session)!;
    await logout();
    await signInFully(DEALER.email, DEALER.password);
    const fresh = fakeRequest.cookies.get(session)!;
    fakeRequest.cookies.set(session, copy);
    await logout();
    fakeRequest.cookies.set(session, fresh);
    expect(await currentUser()).not.toBeNull();
  });

  test("when the database is down the cookie goes all the same, and only a code is logged", async () => {
    await signInFully(DEALER.email, DEALER.password);
    vi.spyOn(prisma.user, "updateMany").mockRejectedValueOnce(Object.assign(new Error(`secret ${DEALER.email}`), { code: "P1001" }));
    const output = await consoleOf(() => logout());
    vi.restoreAllMocks();
    expect(fakeRequest.cookies.has(session)).toBe(false);
    expect(output).toContain("P1001");
    expect(output).not.toContain(DEALER.email);
  });
});

describe("access", () => {
  test("without a session requireUser goes to the login and remembers the page", async () => {
    fakeRequest.open(PORTAL_LEAD);
    expect(await outcome(() => requireUser())).toBe(`/login?next=${encodeURIComponent(PORTAL_LEAD)}`);
  });

  test("a DEALER gets a 404 where an OWNER is needed", async () => {
    await signInFully(DEALER.email, DEALER.password);
    expect(await outcome(() => requireUser("OWNER"))).toBe(404);
    expect(await outcome(() => requireUser())).toBeNull();
  });

  test("away from the platform host there is no user and no login", async () => {
    await signInFully(DEALER.email, DEALER.password);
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
  /** Where both steps lead. */
  async function signedInTo(fields: { email: string; password: string; next: string }) {
    await giveApp(await prisma.user.findUniqueOrThrow({ where: { email: fields.email } }));
    const codePage = new URL(String(await outcome(() => signIn({}, form(fields)))), "https://app.platform.example.com");
    expect(codePage.pathname).toBe("/login/code");
    return outcome(() => signInWithCode({}, form({ code: currentCode(), next: codePage.searchParams.get("next")! })));
  }

  test("back to the lead that was asked for, or the start page of the role", async () => {
    await saveUser(OWNER);
    const { email, password } = DEALER;
    expect(await signedInTo({ email, password, next: PORTAL_LEAD })).toBe(PORTAL_LEAD);
    expect(await signedInTo({ email, password, next: "/admin" })).toBe("/portal");
    expect(await signedInTo({ email, password, next: "" })).toBe("/portal");
    const owner = { email: OWNER.email, password: OWNER.password };
    expect(await signedInTo({ ...owner, next: "" })).toBe("/admin");
    expect(await signedInTo({ ...owner, next: "/admin/dealers/aamotorpdx?before=abc" })).toBe("/admin/dealers/aamotorpdx?before=abc");
  });

  test("somebody who is signed in already goes there too, from each page of the login", async () => {
    await signInFully(DEALER.email, DEALER.password);
    for (const Page of [LoginPage, CodePage, SetupPage]) {
      const opened = (next?: string | string[]) => outcome(() => Page({ searchParams: Promise.resolve({ next }) }));
      expect(await opened(PORTAL_LEAD)).toBe(PORTAL_LEAD);
      for (const next of ["/admin", "https://evil.example", [PORTAL_LEAD, "//evil.example"], undefined]) expect(await opened(next)).toBe("/portal");
    }
  });

  test.each([
    "https://evil.example/portal", "//evil.example", "/\\evil.example", "\\\\evil.example", "/portal/../../evil", "/portal//evil.example",
    "javascript:alert(1)", "/portal\n//evil.example", "/portal@evil.example", "/portalevil", "/login", "/logout", "/%2f%2fevil.example", " /portal/x",
    "/portal/%2e%2e", undefined, 7,
  ])("never to %j", (next) => expect(safeReturnPath(next, "DEALER")).toBe("/portal"));
});

describe("second step", () => {
  const pages = (next = PORTAL_LEAD) =>
    Promise.all([CodePage, SetupPage].map((Page) => outcome(() => Page({ searchParams: Promise.resolve({ next }) }))));
  const start = () => login(DEALER.email, DEALER.password);
  const dealer = () => prisma.user.findUniqueOrThrow({ where: { email: DEALER.email } });
  const events = async () => (await prisma.loginEvent.findMany({ orderBy: { at: "asc" } })).map(({ step, ok }) => `${step} ${ok}`);

  test("at the next login everybody sets up an app first, before anything in the portal opens", async () => {
    expect(await start()).toEqual({ ok: true, role: "DEALER", secondStep: "setup" });
    expect(await currentUser()).toBeNull();
    expect(await outcome(() => requireUser())).toBe("/login?next=%2Fportal");
    expect(await pages()).toEqual([`/login/setup?next=${encodeURIComponent(PORTAL_LEAD)}`, null]);
    const stage = await loginStage();
    if (stage?.name !== "setup") throw new Error("no setup");
    expect(JSON.stringify([...fakeRequest.cookies])).not.toContain(stage.secret);

    expect(await confirmSetup(currentCode(stage.secret, 5))).toEqual({ ok: false, why: "wrong" });
    expect((await dealer()).totpSetUpAt).toBeNull();
    const answer = await setUpApp({}, form({ code: currentCode(stage.secret) }));
    expect(new Set(answer.recoveryCodes).size).toBe(10);
    // Still not in: first the codes are saved.
    expect(await currentUser()).toBeNull();
    expect(await outcome(() => enterPortal(form({ next: PORTAL_LEAD })))).toBe(PORTAL_LEAD);
    expect(await currentUser()).toMatchObject({ email: DEALER.email });
    expect(await events()).toEqual(["PASSWORD true", "SETUP false", "SETUP true"]);

    const user = await dealer();
    const stored = JSON.stringify([user, await prisma.recoveryCode.findMany()]);
    for (const secret of [stage.secret, ...answer.recoveryCodes!]) expect(stored).not.toContain(secret);
    await logout();
    expect(await start()).toEqual({ ok: true, role: "DEALER", secondStep: "code" });
    expect((await pages())[0]).toBeNull();
  });

  test("the recovery codes are shown once; a page that was loaded again can only make new ones", async () => {
    await start();
    const stage = await loginStage();
    const { recoveryCodes: first } = (await setUpApp({}, form({ code: currentCode(stage!.name === "setup" ? stage!.secret : "") }))) as Required<SetupState>;
    expect((await loginStage())!.name).toBe("recovery");
    const { recoveryCodes: second } = (await setUpApp({}, form({ what: "codes" }))) as Required<SetupState>;
    expect(second.some((code) => first.includes(code))).toBe(false);
    await finishSetup();
    // Later nobody can make any without both steps done just now.
    expect((await setUpApp({}, form({ what: "codes" }))).recoveryCodes).toBeUndefined();
    await start();
    expect((await setUpApp({}, form({ what: "codes" }))).recoveryCodes).toBeUndefined();
    expect(await enterCode(first[0], true)).toMatchObject({ ok: false, why: "wrong" });
    expect(await enterCode(second[0], true)).toMatchObject({ ok: true });
  });

  test("of two who set up an app with the same password only the first gets in", async () => {
    await start();
    const late = new Map(fakeRequest.cookies);
    await start();
    const stage = await loginStage();
    expect((await confirmSetup(currentCode(stage!.name === "setup" ? stage!.secret : ""))).ok).toBe(true);
    for (const [name, cookie] of late) fakeRequest.cookies.set(name, cookie);
    expect(await confirmSetup(currentCode())).toEqual({ ok: false, why: "expired" });
    expect(await loginStage()).toBeNull();
  });

  test("a session without the second step doesn't count, nor does the cookie between the steps", async () => {
    await giveApp(await dealer());
    const { secretFor } = await import("@/auth/secret");
    const { stampOf } = await import("@/auth/session");
    const { sealData } = await import("iron-session");
    const data = { userId: (await dealer()).id, stamp: stampOf(await dealer()) };
    const seal = async (what: object) => ({ value: await sealData(what, { password: secretFor("session") }), options: {} });
    fakeRequest.cookies.set("session", await seal(data));
    expect(await currentUser()).toBeNull();
    fakeRequest.cookies.set("session", await seal({ ...data, hasSecondStep: true }));
    expect(await currentUser()).not.toBeNull();
    fakeRequest.cookies.clear();
    await start();
    fakeRequest.cookies.set("session", fakeRequest.cookies.get("login")!);
    expect(await currentUser()).toBeNull();
  });

  test("a code works once, also when it is sent twice at the same time, and no earlier one after it", async () => {
    await giveApp(await dealer());
    await start();
    const half = fakeRequest.cookies.get("login")!;
    const both = await Promise.all([enterCode(currentCode(), false), enterCode(currentCode(), false)]);
    expect(both.filter(({ ok }) => ok)).toHaveLength(1);
    fakeRequest.cookies.set("login", half);
    expect(await enterCode(currentCode(), false)).toEqual({ ok: false, why: "wrong" });
    expect(await enterCode(currentCode(undefined, -1), false)).toEqual({ ok: false, why: "wrong" });
    expect((await enterCode(currentCode(undefined, 1), false)).ok).toBe(true);
  });

  test("a recovery code works once, whatever its case and dashes, and not for somebody else", async () => {
    const { recoveryCodeHash } = await import("@/auth/totp");
    const { id } = await giveApp(await dealer());
    await prisma.recoveryCode.create({ data: { userId: id, codeHash: recoveryCodeHash(id, "abcd-efgh-2345-6722") } });
    await start();
    const answer = () => outcome(() => signInWithCode({}, form({ recovery: " ABCD efgh 2345 6722", next: "" })));
    expect(await answer()).toBe("/portal");
    await start();
    expect((await signInWithCode({}, form({ recovery: "abcd-efgh-2345-6722" }))).error).toMatch(/used before/);
    await saveUser(OWNER);
    await giveApp(await prisma.user.findUniqueOrThrow({ where: { email: OWNER.email } }));
    await prisma.recoveryCode.updateMany({ data: { usedAt: null } });
    await login(OWNER.email, OWNER.password);
    expect((await enterCode("abcd-efgh-2345-6722", true)).ok).toBe(false);
  });

  test("guessing codes is limited per account, however many addresses, and the right code doesn't help then", async () => {
    await giveApp(await dealer());
    for (let i = 0; i < CODE_LIMITS.account; i++) {
      from(`198.51.100.${i}`);
      await start();
      expect(await enterCode("000000", false)).toMatchObject({ why: "wrong" });
    }
    from("198.51.100.200");
    await start();
    expect(await enterCode(currentCode(), false)).toMatchObject({ why: "blocked" });
    expect(await enterCode("abcd-efgh-2345-6722", true)).toMatchObject({ why: "blocked" });
    expect((await signInWithCode({}, form({ code: currentCode() }))).error).toMatch(/15 minutes/);
  });

  test("the password alone makes no browser a known one, and doesn't clear the count of wrong codes", async () => {
    await giveApp(await dealer());
    for (let i = 0; i < CODE_LIMITS.accountAndAddress; i++) {
      await start();
      expect([...fakeRequest.cookies.keys()]).toEqual(["login"]);
      await enterCode("000000", false);
    }
    await start();
    expect(await enterCode(currentCode(), false)).toMatchObject({ why: "blocked" });
  });

  test("between the steps there are 15 minutes (and one for clocks that differ), and a new password or a logout ends them", async () => {
    await giveApp(await dealer());
    const begin = Date.now();
    await start();
    vi.useFakeTimers({ toFake: ["Date"], now: begin + 14 * 60_000 });
    expect((await loginStage())?.name).toBe("code");
    vi.setSystemTime(begin + 17 * 60_000);
    expect(await loginStage()).toBeNull();
    expect(await pages("/portal")).toEqual(["/login?again&next=%2Fportal", "/login?again&next=%2Fportal"]);
    await start();
    await prisma.user.updateMany({ data: { sessionVersion: { increment: 1 } } });
    expect(await enterCode(currentCode(), false)).toEqual({ ok: false, why: "expired" });
  });

  test("away from the platform host there is no second step either", async () => {
    await giveApp(await dealer());
    await start();
    fakeRequest.headers = new Headers({ "x-dealer-slug": "aamotorpdx" });
    expect(await loginStage()).toBeNull();
    expect(await outcome(() => signInWithCode({}, form({ code: currentCode() })))).toBe(404);
  });

  test("every try is written down without what was typed, also for an unknown email", async () => {
    await giveApp(await dealer());
    await login("nobody@dealer.example", "wrong-password-1");
    await login(DEALER.email, "wrong-password-1");
    await start();
    await enterCode("000000", false);
    await enterCode(currentCode(), false);
    expect(await events()).toEqual(["PASSWORD false", "PASSWORD false", "PASSWORD true", "CODE false", "CODE true"]);
    const rows = await prisma.loginEvent.findMany({ orderBy: { at: "asc" } });
    const { id } = await dealer();
    expect(rows.map(({ userId }) => userId)).toEqual([null, id, id, id, id]);
    expect(JSON.stringify(rows)).not.toMatch(/nobody|wrong-password|"000000"/);
  });

  test("without the encryption key nobody gets in, and only a code is logged", async () => {
    vi.stubEnv("PII_ENCRYPTION_KEY", TEST_KEY);
    await giveApp(await dealer());
    vi.stubEnv("PII_ENCRYPTION_KEY", Buffer.alloc(32, 7).toString("base64"));
    await start();
    const output = await consoleOf(async () => {
      expect((await signInWithCode({}, form({ code: currentCode() }))).error).toMatch(/right now/);
    });
    expect(output).toContain("unknown_key");
  });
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
