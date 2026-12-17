import Link from "next/link";
import type { ReactNode } from "react";
import { buttonClass } from "./button";

/** A whole page with one message and a way on to the cars. `children` are more buttons. */
export function SiteMessage({ title, text, children }: { title: string; text?: string; children?: ReactNode }) {
  return (
    <div className="mx-auto max-w-7xl px-5 py-20 sm:px-8 lg:py-32">
      <h1 className="text-3xl font-semibold tracking-tight">{title}</h1>
      {text && <p className="mt-3 max-w-prose text-lg text-ink-2">{text}</p>}
      <div className="mt-8 flex flex-wrap gap-3">
        <Link href="/#cars" className={buttonClass("primary")}>
          See what is for sale
        </Link>
        {children}
      </div>
    </div>
  );
}
