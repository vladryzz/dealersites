import { Phone } from "lucide-react";
import Link from "next/link";
import type { DealerConfig } from "@/dealers";
import { telHref } from "@/dealers/format";
import { countsByType } from "@/inventory/query";
import { HeaderBar } from "./HeaderBar";
import { CarsFlyout, VisitFlyout } from "./HeaderFlyouts";
import { HeaderNav } from "./HeaderNav";
import { HeaderSearch } from "./HeaderSearch";
import { MobileMenu } from "./MobileMenu";

/** Null when the database is away: the menu then has no types, and pages without cars still work. */
const stock = (dealer: DealerConfig) =>
  countsByType(dealer.slug).catch((error: unknown) => {
    console.error("The menu could not count the cars", error);
    return null;
  });

/** A bar of glass over the page; see .site-header in globals.css. */
export async function Header({ dealer }: { dealer: DealerConfig }) {
  const counts = await stock(dealer);
  return (
    <HeaderBar>
      {/* A long name takes two lines rather than losing its end. */}
      <Link
        href="/"
        className={`mr-auto line-clamp-2 min-w-0 leading-tight font-bold tracking-[-0.02em] text-balance wrap-anywhere sm:text-xl ${dealer.name.length > 20 ? "text-base" : "text-xl"}`}
      >
        {dealer.name}
      </Link>
      <HeaderNav
        flyouts={{
          "/#cars": counts && counts.ALL > 0 ? { label: "Types of cars", content: <CarsFlyout counts={counts} /> } : undefined,
          "/visit": { label: "Hours and more", content: <VisitFlyout dealer={dealer} /> },
        }}
      />
      <div className="flex shrink-0 items-center gap-1 lg:ml-auto">
        <HeaderSearch />
        <a href={telHref(dealer.phone)} className="bar-button min-w-11 gap-2 px-3 font-semibold tabular-nums">
          <Phone aria-hidden className="size-5" strokeWidth={1.5} />
          <span className="sr-only">Call </span>
          <span className="max-sm:sr-only lg:max-xl:sr-only">{dealer.phone}</span>
        </a>
        <Link
          href="/finance"
          prefetch={false}
          data-solid
          className="ml-1 inline-flex h-11 items-center rounded-[14px] bg-accent px-4.5 font-semibold whitespace-nowrap text-accent-ink transition hover:bg-accent-hover motion-safe:active:scale-[.97] max-lg:hidden"
        >
          Apply for financing
        </Link>
        <MobileMenu />
      </div>
    </HeaderBar>
  );
}
