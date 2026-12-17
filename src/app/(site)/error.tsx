"use client";

import { buttonClass } from "@/components/button";
import { CallButton } from "@/components/CallButton";
import { useDealerPhone } from "@/components/DealerPhone";

/** A page that failed, for example while the database is away. The header and footer around it stay. */
export default function SiteError() {
  return (
    <div className="mx-auto max-w-7xl px-5 py-20 sm:px-8 lg:py-32">
      <h1 className="text-3xl font-semibold tracking-tight">This page isn&apos;t working right now</h1>
      <p className="mt-3 max-w-prose text-lg text-ink-2">Please try again in a moment, or call us.</p>
      <div className="mt-8 flex flex-wrap gap-3">
        <CallButton dealer={{ phone: useDealerPhone() }} variant="primary" />
        <button type="button" onClick={() => window.location.reload()} className={`${buttonClass("quiet")} cursor-pointer`}>
          Try again
        </button>
      </div>
    </div>
  );
}
