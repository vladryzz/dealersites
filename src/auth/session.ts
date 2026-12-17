import { createHash, randomUUID } from "node:crypto";
import { sealData, unsealData } from "iron-session";
import { cookies, headers } from "next/headers";
import { notFound, redirect } from "next/navigation";
import { cache } from "react";
import { errorCode } from "@/credit/error-code";
import { prisma } from "@/db/client";
import type { Role, User } from "@/generated/prisma/client";
import { visitorAddress } from "@/visitor/address";
import { clearAttempts, startAttempt, type LoginSource } from "./limit";
import { noteLogin } from "./login-log";
import { passwordMatches } from "./password";
import { PLATFORM_PATH_HEADER } from "./platform";
import { secretFor } from "./secret";
import { newSecret } from "./totp";

/** Somebody who is signed in. Never with the password hash, so this can't reach a page. */
export type SessionUser = Pick<User, "id" | "email" | "role" | "dealerSlug">;

/** The three cookies, all encrypted. They hold only ids, and `login` for a moment the key of a new authenticator app. */
const COOKIES = {
  /**
   * Who is signed in, with both steps. `stamp` changes with the password, with the authenticator app and with each
   * logout, which ends every session.
   */
  session: { seconds: 8 * 60 * 60 },
  /** Who gave the right password, until the second step is done. Opens nothing but that step. */
  login: { seconds: 15 * 60 },
  /** A browser that signed in to an account before. Opens nothing; see ATTEMPT_LIMITS. */
  browser: { seconds: 180 * 24 * 60 * 60 },
};
type CookieData = {
  session: { userId: string; stamp: string; hasSecondStep: true };
  login: {
    userId: string;
    stamp: string;
    /** For a user without an app: the key they are about to set up. */
    newSecret?: string;
    /** They have just set up their app, and are shown their recovery codes before they go on. */
    isSetUp?: true;
  };
  browser: { userId: string; browserId: string };
};

const isProduction = () => process.env.NODE_ENV === "production";
/** Browsers accept the __Host- prefix only on a secure cookie for exactly this host. */
const cookieName = (kind: keyof CookieData) => (isProduction() ? `__Host-${kind}` : kind);

export async function readCookie<K extends keyof CookieData>(kind: K): Promise<Partial<CookieData[K]>> {
  // Read first, so that a missing secret shows at once and not only after a login.
  const password = secretFor(kind);
  const seal = (await cookies()).get(cookieName(kind))?.value;
  return seal ? unsealData(seal, { password, ttl: COOKIES[kind].seconds }) : {};
}

export async function writeCookie<K extends keyof CookieData>(kind: K, data: CookieData[K] | null): Promise<void> {
  const { seconds } = COOKIES[kind];
  const value = data ? await sealData(data, { password: secretFor(kind), ttl: seconds }) : "";
  (await cookies()).set(cookieName(kind), value, {
    httpOnly: true,
    secure: isProduction(),
    sameSite: "lax", // not "strict", or the links in our emails would always ask for the login
    path: "/",
    maxAge: data ? seconds : 0,
  });
}

export const stampOf = ({ passwordHash, sessionVersion, totpSetUpAt }: Pick<User, "passwordHash" | "sessionVersion" | "totpSetUpAt">) =>
  createHash("sha256").update(`${sessionVersion}:${passwordHash}:${totpSetUpAt?.getTime() ?? ""}`).digest("base64url").slice(0, 22);

/** One address always compares equal to itself. */
export const normalizeEmail = (email: string) => email.trim().toLowerCase();

type LoginResult = { ok: true; role: Role; secondStep: "code" | "setup" } | { ok: false; blocked: boolean };

/** The browser's own id, if it signed in to this account before. */
export async function knownBrowser(userId: string | undefined): Promise<string | undefined> {
  const browser = await readCookie("browser");
  return userId !== undefined && browser.userId === userId ? browser.browserId : undefined;
}

/**
 * The first step. Says that it failed without saying why: only whether there were too many attempts. The right
 * password opens nothing yet: second-step.ts does the rest.
 */
export async function login(typedEmail: string, password: string): Promise<LoginResult> {
  const email = normalizeEmail(typedEmail);
  const isStorable = email.length <= 254 && !email.includes("\0");
  const user = await prisma.user.findUnique({ where: { email: isStorable ? email : "" } });
  const source: LoginSource = { email, address: await visitorAddress(), browserId: await knownBrowser(user?.id) };

  if (!(await startAttempt(source))) return { ok: false, blocked: true };
  const isRight = (await passwordMatches(password, user?.passwordHash)) && user !== null;
  await noteLogin(user?.id ?? null, "PASSWORD", isRight);
  if (!isRight) return { ok: false, blocked: false };

  await clearAttempts(source);
  const isNew = user.totpSetUpAt === null;
  await writeCookie("login", { userId: user.id, stamp: stampOf(user), ...(isNew && { newSecret: newSecret() }) });
  return { ok: true, role: user.role, secondStep: isNew ? "setup" : "code" };
}

/** After the second step: this is the only place that opens the portal. */
export async function startSession(user: User): Promise<void> {
  const browserId = (await knownBrowser(user.id)) ?? randomUUID();
  await writeCookie("session", { userId: user.id, stamp: stampOf(user), hasSecondStep: true });
  // Only now: a browser that just knows the password must not get attempts of its own.
  await writeCookie("browser", { userId: user.id, browserId });
  await writeCookie("login", null);
}

/**
 * Ends every session of whoever is signed in, on all their devices, so that a copied cookie is worthless
 * too. Without the database at least this browser forgets its cookie.
 */
export async function logout(): Promise<void> {
  try {
    const user = await currentUser();
    if (user) await prisma.user.updateMany({ where: { id: user.id }, data: { sessionVersion: { increment: 1 } } });
  } catch (error) {
    console.error("Sessions not ended", { code: errorCode(error) });
  }
  await writeCookie("session", null);
  await writeCookie("login", null);
}

/** The path the middleware let through on the platform host, or null on any other host. */
export const platformPath = async () => (await headers()).get(PLATFORM_PATH_HEADER);

/**
 * Who is signed in, read from the database once per request: a removed user, another role, a new
 * password and a logout elsewhere count at once. Pages, actions and routes each ask for it, because an
 * action can be posted to any path.
 */
export const currentUser = cache(async (): Promise<SessionUser | null> => {
  const { userId, stamp, hasSecondStep } = await readCookie("session");
  // A session from before there was a second step doesn't count.
  if (!userId || !stamp || !hasSecondStep || (await platformPath()) === null) return null;
  const user = await prisma.user.findUnique({ where: { id: userId } });
  if (!user || user.totpSetUpAt === null || stampOf(user) !== stamp) return null;
  return { id: user.id, email: user.email, role: user.role, dealerSlug: user.dealerSlug };
});

/** For pages. Sends visitors to the login and back; a page for owners doesn't exist for a dealer. */
export async function requireUser(role?: Role): Promise<SessionUser> {
  const path = await platformPath();
  if (path === null) notFound();
  const user = await currentUser();
  if (!user) redirect(`/login?next=${encodeURIComponent(path)}`);
  if (role && user.role !== role) notFound();
  return user;
}

export const canSeeDealer = (user: SessionUser, dealerSlug: string) =>
  user.role === "OWNER" || (user.dealerSlug !== null && user.dealerSlug === dealerSlug);

/**
 * The condition for every query of leads. Never undefined for a dealer: Prisma ignores a condition that
 * is undefined, and would return everybody's.
 */
export const dealerScope = (user: SessionUser): { dealerSlug?: string } =>
  user.role === "OWNER" ? {} : { dealerSlug: user.dealerSlug ?? "" };
