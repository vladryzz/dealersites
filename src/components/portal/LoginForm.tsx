"use client";

import { useActionState } from "react";
import { signIn } from "@/auth/sign-in";
import { buttonClass } from "../button";
import { CONTROL, FieldFrame } from "../forms/Field";

/** Works without JavaScript too. */
export function LoginForm({ next }: { next: string }) {
  const [state, action, isPending] = useActionState(signIn, {});
  return (
    <form action={action} className="mt-6 space-y-4">
      <input type="hidden" name="next" value={next} />
      <div role="alert">
        {state.error && <p className="rounded-lg border border-bad px-3.5 py-3 text-bad">{state.error}</p>}
      </div>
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
      <button
        type="submit"
        aria-disabled={isPending || undefined}
        onClick={(event) => isPending && event.preventDefault()}
        className={`${buttonClass("primary")} mt-2 w-full cursor-pointer aria-disabled:cursor-default aria-disabled:opacity-70`}
      >
        {isPending ? "Signing in…" : "Sign in"}
      </button>
    </form>
  );
}
