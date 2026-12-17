import { decryptPII, encryptPII } from "@/credit/crypto";
import { prisma } from "@/db/client";
import type { Prisma, Role, User } from "@/generated/prisma/client";
import { visitorAddress } from "@/visitor/address";
import { clearAttempts, CODE_LIMITS, startAttempt, type LoginSource } from "./limit";
import { noteLogin } from "./login-log";
import { knownBrowser, normalizeEmail, platformPath, readCookie, stampOf, startSession, writeCookie } from "./session";
import { matchingStep, newRecoveryCodes, recoveryCodeHash } from "./totp";

// The second step of the login, for everybody: a code from an authenticator app, or a recovery code. Whoever has no app
// yet sets one up before anything else opens.

/** Where somebody with the right password stands. */
type Stage =
  | { name: "code"; user: User }
  | { name: "setup"; user: User; secret: string }
  /** The app is set up; only their recovery codes are left to save. */
  | { name: "recovery"; user: User };

/** Null: no right password in the last 15 minutes, or something about the user has changed since. */
export async function loginStage(): Promise<Stage | null> {
  if ((await platformPath()) === null) return null;
  const { userId, stamp, newSecret, isSetUp } = await readCookie("login");
  const user = userId ? await prisma.user.findUnique({ where: { id: userId } }) : null;
  if (!user || stampOf(user) !== stamp) return null;
  if (user.totpSetUpAt === null) return newSecret ? { name: "setup", user, secret: newSecret } : null;
  return { name: isSetUp ? "recovery" : "code", user };
}

const contextOf = (user: User) => ({ kind: "totp", userId: user.id }) as const;

type CodeResult = { ok: true; user: User } | { ok: false; why: "wrong" | "blocked" | "expired" };

async function sourceOf(user: User): Promise<LoginSource> {
  return { email: `code:${user.id}`, address: await visitorAddress(), browserId: await knownBrowser(user.id) };
}

/** Signs in with a code from the app or, if `isRecovery`, with one of the recovery codes. */
export async function enterCode(typed: string, isRecovery: boolean): Promise<CodeResult> {
  const stage = await loginStage();
  if (stage?.name !== "code") return { ok: false, why: "expired" };
  const { user } = stage;
  const source = await sourceOf(user);
  if (!(await startAttempt(source, CODE_LIMITS))) return { ok: false, why: "blocked" };
  const isRight = isRecovery ? await takeRecoveryCode(user, typed) : await takeCode(user, typed);
  await noteLogin(user.id, isRecovery ? "RECOVERY_CODE" : "CODE", isRight);
  if (!isRight) return { ok: false, why: "wrong" };
  await clearAttempts(source);
  await startSession(user);
  return { ok: true, user };
}

/** In one update, so of two people with the same code only one gets in. */
async function takeCode(user: User, typed: string): Promise<boolean> {
  const step = matchingStep(decryptPII<string>(user.totpSecret ?? "", contextOf(user)), typed);
  if (step === null) return false;
  const { count } = await prisma.user.updateMany({
    where: { id: user.id, OR: [{ totpLastStep: null }, { totpLastStep: { lt: step } }] },
    data: { totpLastStep: step },
  });
  return count === 1;
}

async function takeRecoveryCode(user: User, typed: string): Promise<boolean> {
  const { count } = await prisma.recoveryCode.updateMany({
    where: { userId: user.id, codeHash: recoveryCodeHash(user.id, typed), usedAt: null },
    data: { usedAt: new Date() },
  });
  return count === 1;
}

type SetupResult = { ok: true; recoveryCodes: string[] } | { ok: false; why: "wrong" | "blocked" | "expired" };

/** The first code of a new app proves that it has the key. From then on it is needed at every login. */
export async function confirmSetup(typed: string): Promise<SetupResult> {
  const stage = await loginStage();
  if (stage?.name !== "setup") return { ok: false, why: "expired" };
  const { user, secret } = stage;
  const source = await sourceOf(user);
  if (!(await startAttempt(source, CODE_LIMITS))) return { ok: false, why: "blocked" };
  const step = matchingStep(secret, typed);
  await noteLogin(user.id, "SETUP", step !== null);
  if (step === null) return { ok: false, why: "wrong" };
  const data = { totpSecret: encryptPII(secret, contextOf(user)), totpSetUpAt: new Date(), totpLastStep: step };
  const recoveryCodes = await prisma.$transaction(async (tx) => {
    // Somebody else with the password may have been faster.
    const { count } = await tx.user.updateMany({ where: { id: user.id, totpSetUpAt: null }, data });
    return count === 1 ? replaceRecoveryCodes(tx, user.id) : null;
  });
  if (!recoveryCodes) return { ok: false, why: "expired" };
  await clearAttempts(source);
  await writeCookie("login", { userId: user.id, stamp: stampOf({ ...user, ...data }), isSetUp: true });
  return { ok: true, recoveryCodes };
}

/** For somebody who lost the page with their codes before they went on. The earlier codes are gone. */
export async function remakeRecoveryCodes(): Promise<string[] | null> {
  const stage = await loginStage();
  if (stage?.name !== "recovery") return null;
  return prisma.$transaction((tx) => replaceRecoveryCodes(tx, stage.user.id));
}

/** Only their hashes are kept, so this is the one time that anybody sees them. */
async function replaceRecoveryCodes(tx: Prisma.TransactionClient, userId: string): Promise<string[]> {
  const codes = newRecoveryCodes();
  await tx.recoveryCode.deleteMany({ where: { userId } });
  await tx.recoveryCode.createMany({ data: codes.map((code) => ({ userId, codeHash: recoveryCodeHash(userId, code) })) });
  return codes;
}

/** Into the portal, once the recovery codes are saved. */
export async function finishSetup(): Promise<User | null> {
  const stage = await loginStage();
  if (stage?.name !== "recovery") return null;
  await startSession(stage.user);
  return stage.user;
}

/** Forgets somebody's app and recovery codes and signs them out everywhere. They set up an app at the next login. */
export async function resetSecondStep(tx: Prisma.TransactionClient, userId: string): Promise<void> {
  await tx.recoveryCode.deleteMany({ where: { userId } });
  await tx.user.update({
    where: { id: userId },
    data: { totpSecret: null, totpSetUpAt: null, totpLastStep: null, sessionVersion: { increment: 1 } },
    select: { id: true },
  });
}

/** For the command. Returns the user's role, or null if there is no such user. */
export async function resetByEmail(email: string): Promise<Role | null> {
  const user = await prisma.user.findUnique({ where: { email: normalizeEmail(email) }, select: { id: true, role: true } });
  if (user) await prisma.$transaction((tx) => resetSecondStep(tx, user.id));
  return user?.role ?? null;
}

/** For the sample users of a development database only: an app whose key is known, so that nobody needs a phone. */
export async function setAppKey(email: string, secret: string): Promise<void> {
  const { id } = await prisma.user.findUniqueOrThrow({ where: { email }, select: { id: true } });
  const totpSecret = encryptPII(secret, { kind: "totp", userId: id });
  await prisma.user.update({ where: { id }, data: { totpSecret, totpSetUpAt: new Date(), totpLastStep: null }, select: { id: true } });
}
