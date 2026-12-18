"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { type KeyboardEvent, useEffect, useRef } from "react";
import { buttonClass } from "./button";
import { SearchField } from "./HeaderSearch";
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
  const close = () => menu.current?.removeAttribute("open");
  return (
    <details ref={menu} onKeyDown={closeOnEscape} className="phone-menu lg:hidden">
      <summary ref={button} className="bar-button w-11 list-none [&::-webkit-details-marker]:hidden">
        {/* Two lines that cross when it is open. */}
        <span aria-hidden className="menu-lines" />
        <span className="sr-only">Menu</span>
      </summary>
      <div className="glass-panel absolute inset-x-0 top-full z-20 mt-2">
        <span aria-hidden className="glass" />
        <div className="glass-content max-h-[calc(100dvh-var(--header)-0.5rem)] overflow-y-auto">
          <div className="p-1 pb-2">
            <SearchField />
          </div>
          <nav aria-label="Main">
            <ul>
              {NAV_LINKS.map((link) => (
                <li key={link.href}>
                  <Link
                    href={link.href}
                    prefetch={false}
                    aria-current={currentLink(pathname, link.href)}
                    onClick={close}
                    className="flex h-12 items-center rounded-[14px] px-4 text-lg font-medium transition-colors hover:bg-ink/7 aria-[current]:bg-ink/7 aria-[current]:font-semibold"
                  >
                    {link.label}
                  </Link>
                </li>
              ))}
            </ul>
          </nav>
          <div className="p-1 pt-2">
            <Link href="/finance" prefetch={false} onClick={close} className={`${buttonClass("primary")} w-full`}>
              Apply for financing
            </Link>
          </div>
        </div>
      </div>
    </details>
  );
}
