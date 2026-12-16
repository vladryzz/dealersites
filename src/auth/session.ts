import { createHash, randomUUID } from "node:crypto";
import { isIP } from "node:net";
import { sealData, unsealData } from "iron-session";
import { cookies, headers } from "next/headers";
import { notFound, redirect } from "next/navigation";
import { cache } from "react";
import { errorCode } from "@/credit/error-code";
import { prisma } from "@/db/client";
import type { Role, User } from "@/generated/prisma/client";
import { clearAttempts, startAttempt, type LoginSource } from "./limit";
import { passwordMatches } from "./password";
import { PLATFORM_PATH_HEADER } from "./platform";
import { secretFor } from "./secret";

/** Somebody who is signed in. Never with the password hash, so this can't reach a page. */
export type SessionUser = Pick<User, "id" | "email" | "role" | "dealerSlug">;

/** The two cookies. Both are encrypted and hold only ids. */
const COOKIES = {
  /** Who is signed in. `stamp` changes with the password and with each logout, which ends every session. */
  session: { seconds: 8 * 60 * 60 },
  /** A browser that signed in to an account before. Opens nothing; see ATTEMPT_LIMITS. */
  browser: { seconds: 180 * 24 * 60 * 60 },
};
type CookieData = { session: { userId: string; stamp: string }; browser: { userId: string; browserId: string } };

const isProduction = () => process.env.NODE_ENV === "production";
/** Browsers accept the __Host- prefix only on a secure cookie for exactly this host. */
const cookieName = (kind: keyof CookieData) => (isProduction() ? `__Host-${kind}` : kind);

async function readCookie<K extends keyof CookieData>(kind: K): Promise<Partial<CookieData[K]>> {
  // Read first, so that a missing secret shows at once and not only after a login.
  const password = secretFor(kind);
  const seal = (await cookies()).get(cookieName(kind))?.value;
  return seal ? unsealData(seal, { password, ttl: COOKIES[kind].seconds }) : {};
}

async function writeCookie<K extends keyof CookieData>(kind: K, data: CookieData[K] | null): Promise<void> {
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

const stampOf = ({ passwordHash, sessionVersion }: Pick<User, "passwordHash" | "sessionVersion">) =>
  createHash("sha256").update(`${sessionVersion}:${passwordHash}`).digest("base64url").slice(0, 22);

/** One address always compares equal to itself. */
export const normalizeEmail = (email: string) => email.trim().toLowerCase();

/**
 * The address the request came from, or null if that isn't known. Vercel writes its own header, also
 * with a proxy in front: https://vercel.com/docs/headers/request-headers. Elsewhere a visitor could
 * forge that one, so there it isn't read.
 */
async function visitorAddress(): Promise<string | null> {
  const name = process.env.VERCEL ? "x-vercel-forwarded-for" : "x-forwarded-for";
  const address = (await headers()).get(name)?.split(",")[0].trim() ?? "";
  if (isIP(address)) return address;
  console.warn("Login without a visitor's address", { code: "no_address" });
  return null;
}

type LoginResult = { ok: true; user: SessionUser } | { ok: false; blocked: boolean };

/** Signs in, or says that it failed without saying why: only whether there were too many attempts. */
export async function login(typedEmail: string, password: string): Promise<LoginResult> {
  const email = normalizeEmail(typedEmail);
  const browser = await readCookie("browser");
  const isStorable = email.length <= 254 && !email.includes("\0");
  const user = await prisma.user.findUnique({ where: { email: isStorable ? email : "" } });
  const isKnown = user !== null && browser.userId === user.id;
  const source: LoginSource = { email, address: await visitorAddress(), browserId: isKnown ? browser.browserId : undefined };

  if (!(await startAttempt(source))) return { ok: false, blocked: true };
  if (!(await passwordMatches(password, user?.passwordHash)) || !user) return { ok: false, blocked: false };

  await clearAttempts(source);
  await writeCookie("session", { userId: user.id, stamp: stampOf(user) });
  await writeCookie("browser", { userId: user.id, browserId: source.browserId ?? randomUUID() });
  return { ok: true, user: { id: user.id, email: user.email, role: user.role, dealerSlug: user.dealerSlug } };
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
}

/** The path the middleware let through on the platform host, or null on any other host. */
export const platformPath = async () => (await headers()).get(PLATFORM_PATH_HEADER);

/**
 * Who is signed in, read from the database once per request: a removed user, another role, a new
 * password and a logout elsewhere count at once. Pages, actions and routes each ask for it, because an
 * action can be posted to any path.
 */
export const currentUser = cache(async (): Promise<SessionUser | null> => {
  const { userId, stamp } = await readCookie("session");
  if (!userId || !stamp || (await platformPath()) === null) return null;
  const user = await prisma.user.findUnique({ where: { id: userId } });
  if (!user || stampOf(user) !== stamp) return null;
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
