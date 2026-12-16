"use client";

import { buttonClass } from "@/components/button";

export default function PlatformError() {
  return (
    <main className="mx-auto max-w-7xl px-5 py-20 sm:px-8 lg:py-32">
      <h1 className="text-[1.75rem] leading-[1.15] font-semibold tracking-[-0.02em] sm:text-[2rem]">This page didn&apos;t load</h1>
      <p className="mt-3 text-ink-2">The problem is on our side, and no lead is lost. Please try again in a minute.</p>
      <button type="button" onClick={() => window.location.reload()} className={`${buttonClass("primary")} mt-8 cursor-pointer`}>
        Load it again
      </button>
    </main>
  );
}
