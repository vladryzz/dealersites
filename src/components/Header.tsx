import { Phone } from "lucide-react";
import Link from "next/link";
import type { DealerConfig } from "@/dealers";
import { telHref } from "@/dealers/format";
import { HeaderBar } from "./HeaderBar";
import { HeaderNav } from "./HeaderNav";
import { MobileMenu } from "./MobileMenu";

/** On the home page it lies on the picture; see .site-header in globals.css. */
export function Header({ dealer }: { dealer: DealerConfig }) {
  return (
    <HeaderBar>
      <div className="relative mx-auto flex h-(--header) max-w-7xl items-center gap-2.5 px-5 sm:px-8 lg:gap-8">
        {/* A long name takes two lines rather than losing its end. */}
        <Link
          href="/"
          className={`mr-auto line-clamp-2 min-w-0 leading-tight font-bold tracking-[-0.02em] text-balance wrap-anywhere sm:text-xl ${dealer.name.length > 20 ? "text-base" : "text-xl"}`}
        >
          {dealer.name}
        </Link>
        <HeaderNav />
        <a
          href={telHref(dealer.phone)}
          className="inline-flex h-11 min-w-12 shrink-0 items-center justify-center gap-2 rounded-[10px] border border-line bg-surface px-3.5 font-semibold tabular-nums transition-[background-color,border-color,scale] hover:bg-well motion-safe:active:scale-[.97] lg:h-10"
        >
          <Phone aria-hidden className="size-5" strokeWidth={1.5} />
          <span className="sr-only">Call </span>
          <span className="max-sm:sr-only">{dealer.phone}</span>
        </a>
        <MobileMenu />
      </div>
    </HeaderBar>
  );
}
