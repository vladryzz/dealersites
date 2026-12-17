"use server";

import { notFound, redirect } from "next/navigation";
import { errorCode } from "@/credit/error-code";
import { WINDOW_MS } from "./limit";
import { safeReturnPath } from "./return-path";
import { confirmSetup, enterCode, finishSetup, remakeRecoveryCodes } from "./second-step";
import { login, platformPath } from "./session";

// The forms of the login, with or without JavaScript.

export type SignInState = { error?: string; email?: string };

const text = (form: FormData, name: string) => String(form.get(name) ?? "");
const TOO_MANY = `Too many attempts. Please wait ${WINDOW_MS / 60_000} minutes and try again.`;
const NOT_NOW = "We can't sign you in right now. Please try again in a few minutes.";

/** Runs a step. Null if it failed for a reason that isn't the visitor's. */
async function attempt<T>(step: () => Promise<T>): Promise<T | null> {
  if ((await platformPath()) === null) notFound();
  try {
    return await step();
  } catch (error) {
    console.error("Login failed", { code: errorCode(error) });
    return null;
  }
}

/** The first step: email and password. */
export async function signIn(_previous: SignInState, form: FormData): Promise<SignInState> {
  const email = text(form, "email");
  const result = await attempt(() => login(email, text(form, "password")));
  if (!result) return { email, error: NOT_NOW };
  if (result.ok) redirect(`/login/${result.secondStep}?next=${encodeURIComponent(safeReturnPath(form.get("next"), result.role))}`);
  return { email, error: result.blocked ? TOO_MANY : "That email and password don't match." };
}

const CODE_ERRORS = {
  blocked: TOO_MANY,
  /** Hardly ever seen: the page goes back to the first step by itself. */
  expired: "This took too long. Please start again.",
  wrong: "That code isn't right. Use the one your app shows now. Each code works only once.",
};

export type CodeState = { error?: string; isRecovery?: boolean };

/** The second step: a code from the app, or a recovery code. */
export async function signInWithCode(_previous: CodeState, form: FormData): Promise<CodeState> {
  const isRecovery = form.has("recovery");
  const result = await attempt(() => enterCode(text(form, isRecovery ? "recovery" : "code"), isRecovery));
  if (!result) return { isRecovery, error: NOT_NOW };
  if (result.ok) redirect(safeReturnPath(form.get("next"), result.user.role));
  const error = result.why === "wrong" && isRecovery ? "That recovery code isn't right, or it was used before." : CODE_ERRORS[result.why];
  return { isRecovery, error };
}

export type SetupState = { error?: string; recoveryCodes?: string[] };

/** The first code of a new app, or new recovery codes for somebody who lost sight of the first ones. */
export async function setUpApp(_previous: SetupState, form: FormData): Promise<SetupState> {
  const wantsCodes = form.get("what") === "codes";
  const result = await attempt<Awaited<ReturnType<typeof confirmSetup>>>(async () => {
    if (!wantsCodes) return confirmSetup(text(form, "code"));
    const recoveryCodes = await remakeRecoveryCodes();
    return recoveryCodes ? { ok: true, recoveryCodes } : { ok: false, why: "expired" };
  });
  if (!result) return { error: NOT_NOW };
  return result.ok ? { recoveryCodes: result.recoveryCodes } : { error: CODE_ERRORS[result.why] };
}

/** Into the portal, after the recovery codes. */
export async function enterPortal(form: FormData): Promise<void> {
  const user = await attempt(finishSetup);
  redirect(user ? safeReturnPath(form.get("next"), user.role) : "/login");
}
