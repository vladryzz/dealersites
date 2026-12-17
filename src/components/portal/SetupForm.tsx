"use client";

import { useActionState, useEffect, useRef, type ReactNode } from "react";
import { enterPortal, setUpApp } from "@/auth/sign-in";
import { CodeField } from "./CodeField";
import { LoginError } from "./LoginCard";
import { PAGE_TITLE } from "./styles";
import { SubmitButton } from "./SubmitButton";

type App = { secret: string; uri: string; qrCode: ReactNode };

/**
 * Sets up the second step: the app and its first code, then the recovery codes. Those exist only in the answer to the
 * first code, so a page that was loaded again can only offer new ones. `app` is null once the app is set up.
 */
export function SetupForm({ next, app }: { next: string; app: App | null }) {
  const [{ error, recoveryCodes }, action] = useActionState(setUpApp, {});
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    if (recoveryCodes) heading.current?.focus();
  }, [recoveryCodes]);

  if (recoveryCodes || !app) {
    return (
      <>
        <h1 ref={heading} tabIndex={-1} className={`${PAGE_TITLE} outline-none`}>Save your recovery codes</h1>
        {recoveryCodes ? (
          <>
            <p className="mt-3 text-pretty text-ink-2">
              If your phone is ever gone, one of these signs you in instead. Each works once. Print them or put them in your password
              manager, not on the same phone.
            </p>
            <ul className="mt-5 grid gap-x-6 gap-y-2 rounded-lg bg-well p-4 font-mono text-sm sm:grid-cols-2">
              {recoveryCodes.map((code) => <li key={code}>{code}</li>)}
            </ul>
            <p className="mt-4 font-medium">You won&apos;t see them again.</p>
          </>
        ) : (
          <>
            <p className="mt-3 text-pretty text-ink-2">Your app is set up. We show recovery codes only once. If you didn&apos;t save them, make new ones.</p>
            <div className="mt-6 space-y-4">
              <LoginError error={error} />
              <form action={action}>
                <input type="hidden" name="what" value="codes" />
                <SubmitButton busy="Making them…" variant="quiet">Make new codes</SubmitButton>
              </form>
            </div>
          </>
        )}
        <form action={enterPortal} className="mt-4">
          <input type="hidden" name="next" value={next} />
          <SubmitButton busy="Opening…">I saved my codes</SubmitButton>
        </form>
      </>
    );
  }
  return (
    <>
      <h1 className={PAGE_TITLE}>Set up your second step</h1>
      <p className="mt-3 text-pretty text-ink-2">
        People trust this site with their Social Security number, so a password alone isn&apos;t enough. From now on you also need a code from your phone.
      </p>
      <ol className="mt-6 space-y-6">
        <li>
          <p className="font-medium">1. Get an authenticator app</p>
          <p className="mt-1 text-pretty text-ink-2">Google Authenticator, Microsoft Authenticator or your password manager. If you have one, use that.</p>
        </li>
        <li>
          <p className="font-medium">2. Scan this with the app</p>
          <div className="mt-3">{app.qrCode}</div>
          <p className="mt-3 text-pretty text-ink-2">
            On this phone already?{" "}
            <a href={app.uri} className="font-medium text-ink underline underline-offset-4 hover:no-underline">Open your app</a>. Or type this key into it:
          </p>
          <p className="mt-2 rounded-lg bg-well px-3.5 py-3 font-mono text-sm wrap-anywhere">{app.secret.match(/.{4}/g)!.join(" ")}</p>
        </li>
        <li>
          <p className="font-medium">3. Enter the code it shows</p>
          <form action={action} className="mt-3 space-y-4">
            <LoginError error={error} />
            <CodeField label="Six-digit code" />
            <SubmitButton busy="Checking…">Continue</SubmitButton>
          </form>
        </li>
      </ol>
    </>
  );
}
