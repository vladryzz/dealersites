"use client";

import { Menu, X } from "lucide-react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { type KeyboardEvent, useEffect, useRef } from "react";
import { currentLink, NAV_LINKS } from "./nav";

/** A <details> menu, so it opens without JavaScript. Script only closes it: on a link, on a tap elsewhere or on Escape. */
export function MobileMenu() {
  const menu = useRef<HTMLDetailsElement>(null);
  const button = useRef<HTMLElement>(null);

  const pathname = usePathname();

  useEffect(() => {
    const closeOutside = ({ target }: PointerEvent) => {
      if (menu.current?.open && !menu.current.contains(target as Node)) menu.current.open = false;
    };
    document.addEventListener("pointerdown", closeOutside);
    return () => document.removeEventListener("pointerdown", closeOutside);
  }, []);

  const closeOnEscape = (event: KeyboardEvent) => {
    if (event.key !== "Escape" || !menu.current?.open) return;
    menu.current.open = false;
    button.current?.focus();
  };
  return (
    <details ref={menu} onKeyDown={closeOnEscape} className="group lg:hidden">
      <summary
        ref={button}
        className="flex h-11 w-12 cursor-pointer list-none items-center justify-center rounded-[10px] border border-line bg-surface transition-[background-color,border-color,scale] hover:bg-well motion-safe:active:scale-[.97] [&::-webkit-details-marker]:hidden"
      >
        <Menu aria-hidden className="size-5 group-open:hidden" strokeWidth={1.5} />
        <X aria-hidden className="size-5 not-group-open:hidden" strokeWidth={1.5} />
        <span className="sr-only">Menu</span>
      </summary>
      <nav
        aria-label="Main"
        className="absolute inset-x-3 top-full z-20 mt-2 max-h-[calc(100dvh-var(--header)-1rem)] overflow-y-auto rounded-xl border border-line bg-surface p-2 shadow-float"
      >
        <ul>
          {NAV_LINKS.map((link) => (
            <li key={link.href}>
              <Link
                href={link.href}
                prefetch={false}
                aria-current={currentLink(pathname, link.href)}
                onClick={() => menu.current?.removeAttribute("open")}
                className="flex h-12 items-center rounded-lg px-4 font-medium transition-colors hover:bg-well aria-[current]:bg-well aria-[current]:font-semibold"
              >
                {link.label}
              </Link>
            </li>
          ))}
        </ul>
      </nav>
    </details>
  );
}
