"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { currentLink, HEADER_LINKS } from "./nav";

export function HeaderNav() {
  const pathname = usePathname();
  return (
    <nav aria-label="Main" className="max-lg:hidden">
      <ul className="flex">
        {HEADER_LINKS.map(({ href, label }) => (
          <li key={href}>
            <Link
              href={href}
              prefetch={false}
              aria-current={currentLink(pathname, href)}
              className="flex h-11 items-center px-3.5 font-medium whitespace-nowrap text-ink-2 decoration-2 underline-offset-8 transition-colors hover:text-ink hover:underline hover:decoration-1 aria-[current]:text-ink aria-[current]:underline aria-[current]:decoration-2"
            >
              {label}
            </Link>
          </li>
        ))}
      </ul>
    </nav>
  );
}
