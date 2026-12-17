"use client";

import { useActionState } from "react";
import { signInWithCode } from "@/auth/sign-in";
import { CONTROL, FieldFrame } from "../forms/Field";
import { CodeField } from "./CodeField";
import { LoginError } from "./LoginCard";
import { SubmitButton } from "./SubmitButton";

/** The code from the app, or below it a recovery code. Works without JavaScript too. */
export function CodeForm({ next }: { next: string }) {
  const [state, action] = useActionState(signInWithCode, {});
  return (
    <>
      <div className="mt-6">
        <LoginError error={state.error} />
      </div>
      <form action={action} className="mt-4 space-y-4">
        <input type="hidden" name="next" value={next} />
        <CodeField label="Six-digit code" />
        <SubmitButton busy="Checking…">Sign in</SubmitButton>
      </form>
      <details className="group mt-5" open={state.isRecovery}>
        <summary className="-mx-2 inline-flex min-h-11 cursor-pointer items-center rounded-lg px-2 font-medium underline underline-offset-4 hover:no-underline">
          Use a recovery code instead
        </summary>
        <form action={action} className="mt-2 space-y-4">
          <input type="hidden" name="next" value={next} />
          <FieldFrame id="recovery" label="Recovery code">
            <input id="recovery" name="recovery" required autoComplete="off" autoCapitalize="none" spellCheck={false} maxLength={40} className={`${CONTROL} h-12`} />
          </FieldFrame>
          <SubmitButton busy="Checking…" variant="quiet">Sign in with it</SubmitButton>
        </form>
      </details>
    </>
  );
}
