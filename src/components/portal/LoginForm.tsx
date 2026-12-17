"use client";

import { useActionState } from "react";
import { signIn } from "@/auth/sign-in";
import { CONTROL, FieldFrame } from "../forms/Field";
import { LoginError } from "./LoginCard";
import { SubmitButton } from "./SubmitButton";

/** Works without JavaScript too. */
export function LoginForm({ next }: { next: string }) {
  const [state, action] = useActionState(signIn, {});
  return (
    <form action={action} className="mt-6 space-y-4">
      <input type="hidden" name="next" value={next} />
      <LoginError error={state.error} />
      <FieldFrame id="email" label="Email">
        <input
          id="email"
          name="email"
          type="email"
          required
          autoComplete="username"
          autoCapitalize="none"
          spellCheck={false}
          defaultValue={state.email}
          className={`${CONTROL} h-12`}
        />
      </FieldFrame>
      <FieldFrame id="password" label="Password">
        <input id="password" name="password" type="password" required autoComplete="current-password" className={`${CONTROL} h-12`} />
      </FieldFrame>
      <SubmitButton busy="Signing in…" className="mt-2 w-full">Sign in</SubmitButton>
    </form>
  );
}
