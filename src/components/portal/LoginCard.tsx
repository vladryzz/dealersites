import type { ReactNode } from "react";

/** Around each step of the login. */
export function LoginCard({ children }: { children: ReactNode }) {
  return (
    <main className="mx-auto max-w-md px-5 pt-12 pb-16 sm:pt-[14vh]">
      <div className="sm:rounded-xl sm:border sm:border-line sm:bg-surface sm:p-8">{children}</div>
    </main>
  );
}

/** A problem with what was sent. Always there, so that screen readers notice when one appears. */
export function LoginError({ error }: { error?: string }) {
  return (
    <div role="alert">
      {error && <p className="rounded-lg border border-bad px-3.5 py-3 text-bad">{error}</p>}
    </div>
  );
}
