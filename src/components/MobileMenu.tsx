"use client";

import { Menu } from "lucide-react";
import Link from "next/link";
import { type KeyboardEvent, useEffect, useRef } from "react";
import { NAV_LINKS } from "./nav";

/** A <details> menu, so it opens without JavaScript. Script only closes it: on a link, on a tap elsewhere or on Escape. */
export function MobileMenu() {
  const menu = useRef<HTMLDetailsElement>(null);
  const button = useRef<HTMLElement>(null);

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
    <details ref={menu} onKeyDown={closeOnEscape} className="lg:hidden">
      <summary
        ref={button}
        className="-mr-3 flex h-11 cursor-pointer list-none items-center gap-2 rounded-lg px-3 font-medium hover:bg-well [&::-webkit-details-marker]:hidden"
      >
        <Menu aria-hidden className="size-5" strokeWidth={1.5} />
        Menu
      </summary>
      <nav
        aria-label="Main"
        className="absolute inset-x-3 top-full z-20 mt-2 rounded-xl border border-line bg-surface p-2 shadow-float"
      >
        <ul>
          {NAV_LINKS.map((link) => (
            <li key={link.href}>
              <Link
                href={link.href}
                prefetch={false}
                onClick={() => menu.current?.removeAttribute("open")}
                className="flex h-12 items-center rounded-lg px-4 font-medium hover:bg-well"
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
