import { MapPin, Phone } from "lucide-react";
import Link from "next/link";
import type { DealerConfig } from "@/dealers";
import { directionsHref, telHref } from "@/dealers/format";
import { MobileMenu } from "./MobileMenu";
import { NAV_LINKS } from "./nav";

export function Header({ dealer }: { dealer: DealerConfig }) {
  const { street, city, state, zip } = dealer.address;
  return (
    <header>
      <div className="bg-deep text-sm text-on-deep">
        <div className="mx-auto flex max-w-7xl items-center justify-between gap-4 px-5 sm:px-8">
          <a
            href={directionsHref(dealer)}
            className="flex min-h-11 items-center gap-2 underline-offset-4 outline-on-deep hover:underline"
          >
            <MapPin aria-hidden className="size-4 shrink-0" strokeWidth={1.5} />
            <span>
              {street}
              <span className="max-sm:hidden">
                , {city}, {state} {zip}
              </span>
            </span>
          </a>
          <a
            href={telHref(dealer.phone)}
            className="flex min-h-11 shrink-0 items-center gap-2 font-medium tabular-nums underline-offset-4 outline-on-deep hover:underline"
          >
            <Phone aria-hidden className="size-4" strokeWidth={1.5} />
            <span className="sr-only">Call </span>
            {dealer.phone}
          </a>
        </div>
      </div>
      <div className="border-b border-line">
        <div className="relative mx-auto flex h-16 max-w-7xl items-center justify-between gap-6 px-5 sm:h-20 sm:px-8">
          <Link href="/" className="text-xl font-bold tracking-tight sm:text-2xl">
            {dealer.name}
          </Link>
          <nav aria-label="Main" className="-mr-3.5 max-lg:hidden">
            <ul className="flex gap-1">
              {NAV_LINKS.map((link) => (
                <li key={link.href}>
                  <Link
                    href={link.href}
                    prefetch={false}
                    className="flex h-11 items-center rounded-lg px-3.5 font-medium text-ink-2 transition-colors hover:bg-well hover:text-ink"
                  >
                    {link.label}
                  </Link>
                </li>
              ))}
            </ul>
          </nav>
          <MobileMenu />
        </div>
      </div>
    </header>
  );
}
