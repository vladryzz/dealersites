import Link from "next/link";
import type { DealerConfig } from "@/dealers";
import { fullAddress, telHref } from "@/dealers/format";
import { FOOTER_LINKS } from "./nav";

export function Footer({ dealer }: { dealer: DealerConfig }) {
  return (
    <footer className="border-t border-line">
      <div className="mx-auto flex max-w-7xl flex-col justify-between gap-8 px-5 py-12 sm:px-8 md:flex-row">
        <div className="text-ink-2">
          <p className="text-lg font-bold tracking-tight text-ink">{dealer.name}</p>
          <p className="mt-2">{fullAddress(dealer)}</p>
          <a
            href={telHref(dealer.phone)}
            className="inline-flex min-h-11 items-center tabular-nums underline-offset-4 hover:underline"
          >
            {dealer.phone}
          </a>
        </div>
        <nav aria-label="Footer">
          <ul className="grid grid-cols-2 gap-x-10 sm:grid-cols-3 lg:grid-cols-4">
            {FOOTER_LINKS.map((link) => (
              <li key={link.href}>
                <Link
                  href={link.href}
                  prefetch={false}
                  className="inline-flex min-h-11 items-center text-ink-2 underline-offset-4 hover:text-ink hover:underline"
                >
                  {link.label}
                </Link>
              </li>
            ))}
          </ul>
        </nav>
      </div>
    </footer>
  );
}
