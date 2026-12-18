"use client";

import { ChevronDown } from "lucide-react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { type PointerEvent, type ReactNode, useCallback, useEffect, useRef, useState } from "react";
import { Flyout } from "./Flyout";
import { flyoutId, useMenus } from "./HeaderBar";
import { currentLink, HEADER_LINKS } from "./nav";

/** Long enough to cross the gap between the bar and its panel. */
const CLOSE_AFTER_MS = 160;

type Spot = { left: number; width: number };

/** The links, with a highlight that slides to the one in use. `flyouts` has the dropdowns by the links' addresses. */
export function HeaderNav({ flyouts }: { flyouts: Record<string, { label: string; content: ReactNode } | undefined> }) {
  const pathname = usePathname();
  const { open, setOpen, isReady } = useMenus();
  const list = useRef<HTMLUListElement>(null);
  const closing = useRef(0);
  /** The address of the link under the mouse or with the keyboard on it. */
  const [pointed, setPointed] = useState<string | null>(null);
  const [spot, setSpot] = useState<Spot | null>(null);
  /** Whether the highlight was there already. If not, it appears in its place and doesn't slide there. */
  const [isSliding, setIsSliding] = useState(false);

  const target = pointed ?? HEADER_LINKS.find(({ href }) => href === open || currentLink(pathname, href))?.href ?? null;

  const measure = useCallback(() => {
    const item = target && list.current?.querySelector<HTMLElement>(`[data-menu="${target}"]`);
    setSpot((before) => {
      setIsSliding(before !== null);
      return item ? { left: item.offsetLeft, width: item.offsetWidth } : null;
    });
  }, [target]);

  useEffect(() => {
    measure();
    // The font arrives, or the window gets wider.
    const observer = new ResizeObserver(measure);
    observer.observe(list.current!);
    return () => observer.disconnect();
  }, [measure]);

  useEffect(() => () => window.clearTimeout(closing.current), []);

  const enter = ({ pointerType }: PointerEvent, href: string) => {
    if (pointerType !== "mouse") return;
    window.clearTimeout(closing.current);
    setPointed(href);
    // A mouse that passes by doesn't take away a search that somebody is typing.
    setOpen((now) => (now === "search" ? now : flyouts[href] ? href : null));
  };
  const leave = ({ pointerType }: PointerEvent, href: string) => {
    if (pointerType !== "mouse") return;
    setPointed(null);
    window.clearTimeout(closing.current);
    closing.current = window.setTimeout(() => setOpen((now) => (now === href ? null : now)), CLOSE_AFTER_MS);
  };

  return (
    <nav aria-label="Main" className="max-lg:hidden">
      <ul ref={list} className="relative flex">
        <li
          aria-hidden
          className="nav-spot"
          data-sliding={isSliding ? "" : undefined}
          style={spot ? { transform: `translateX(${spot.left}px)`, width: spot.width, opacity: 1 } : undefined}
        />
        {HEADER_LINKS.map(({ href, label }) => {
          const flyout = flyouts[href];
          return (
            <li
              key={href}
              data-menu={href}
              className="relative flex"
              onPointerEnter={(event) => enter(event, href)}
              onPointerLeave={(event) => leave(event, href)}
              onFocus={() => setPointed(href)}
              onBlur={() => setPointed(null)}
            >
              <Link
                href={href}
                prefetch={false}
                aria-current={currentLink(pathname, href)}
                onClick={() => setOpen(null)}
                className={`flex h-11 items-center rounded-[14px] font-medium whitespace-nowrap aria-[current]:font-semibold ${flyout ? "pl-3.5" : "px-3.5"} ${isReady ? "" : "underline-offset-8 aria-[current]:underline"}`}
              >
                {label}
              </Link>
              {flyout && (
                <button
                  type="button"
                  aria-label={flyout.label}
                  aria-expanded={open === href}
                  aria-controls={flyoutId(href)}
                  // With a mouse it is open already.
                  onClick={({ nativeEvent }) => {
                    const isMouse = (nativeEvent as unknown as { pointerType?: string }).pointerType === "mouse";
                    setOpen((now) => (now === href && !isMouse ? null : href));
                  }}
                  className={`grid h-11 w-7 cursor-pointer place-items-center rounded-[14px] pr-2 ${isReady ? "" : "invisible"}`}
                >
                  <ChevronDown aria-hidden className={`size-4 transition-transform duration-250 ${open === href ? "rotate-180" : ""}`} strokeWidth={1.5} />
                </button>
              )}
              {flyout && (
                <Flyout name={href} className="left-1/2 -translate-x-1/2">
                  {flyout.content}
                </Flyout>
              )}
            </li>
          );
        })}
      </ul>
    </nav>
  );
}
