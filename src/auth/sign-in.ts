"use server";

import { notFound, redirect } from "next/navigation";
import { errorCode } from "@/credit/error-code";
import { WINDOW_MS } from "./limit";
import { safeReturnPath } from "./return-path";
import { login, platformPath } from "./session";

export type SignInState = { error?: string; email?: string };

const text = (form: FormData, name: string) => String(form.get(name) ?? "");

/** The login form, with or without JavaScript. */
export async function signIn(_previous: SignInState, form: FormData): Promise<SignInState> {
  if ((await platformPath()) === null) notFound();
  const email = text(form, "email");
  let result: Awaited<ReturnType<typeof login>>;
  try {
    result = await login(email, text(form, "password"));
  } catch (error) {
    console.error("Login failed", { code: errorCode(error) });
    return { email, error: "We can't sign you in right now. Please try again in a few minutes." };
  }
  if (result.ok) redirect(safeReturnPath(form.get("next"), result.user.role));
  return {
    email,
    error: result.blocked
      ? `Too many attempts. Please wait ${WINDOW_MS / 60_000} minutes and try again.`
      : "That email and password don't match.",
  };
}
