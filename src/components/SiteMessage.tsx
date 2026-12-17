import Link from "next/link";
import type { ReactNode } from "react";
import { buttonClass } from "./button";

/** A whole page with one message and a way on to the cars. `children` are more buttons. */
export function SiteMessage({ title, text, children }: { title: string; text?: string; children?: ReactNode }) {
  return (
    <div className="mx-auto max-w-7xl px-5 py-20 sm:px-8 lg:py-32">
      <h1 className="text-[2.5rem] leading-[1.05] font-semibold tracking-[-0.03em] text-balance sm:text-[3.25rem] lg:text-6xl lg:max-w-4xl">{title}</h1>
      {text && <p className="mt-4 max-w-prose text-pretty text-lg text-ink-2">{text}</p>}
      <div className="mt-8 flex flex-wrap gap-3">
        <Link href="/#cars" className={buttonClass("primary")}>
          See what is for sale
        </Link>
        {children}
      </div>
    </div>
  );
}
