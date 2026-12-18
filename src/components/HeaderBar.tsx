"use client";

import { usePathname } from "next/navigation";
import { createContext, type Dispatch, type FocusEvent, type ReactNode, type SetStateAction, useContext, useEffect, useRef, useState } from "react";
import { GlassLens } from "./GlassLens";

/** The veil under the clear header gets lighter further down: white text on a white picture has 4.5:1 up to here. */
const CLEAR_UNTIL = 40;

type Menus = {
  /** Which dropdown is open. One at a time. */
  open: string | null;
  setOpen: Dispatch<SetStateAction<string | null>>;
  /** The script runs, so the buttons work. */
  isReady: boolean;
};

const MenusContext = createContext<Menus | null>(null);

export const useMenus = () => useContext(MenusContext)!;

/** The id of a dropdown, for the button that opens it. */
export const flyoutId = (name: string) => `flyout-${name}`;

/**
 * The glass bar. Says in its attributes whether the page is scrolled and what is behind it, and closes what is open on Escape, on a click
 * elsewhere and when the keyboard goes on. The look is in globals.css.
 */
export function HeaderBar({ children }: { children: ReactNode }) {
  const pathname = usePathname();
  const header = useRef<HTMLElement>(null);
  /** Undefined until the script runs. */
  const [isScrolled, setIsScrolled] = useState<boolean>();
  /** The picture or a black section is behind the bar. */
  const [isOnDark, setIsOnDark] = useState(false);
  const [open, setOpen] = useState<string | null>(null);

  useEffect(() => {
    const look = () => {
      setIsScrolled(window.scrollY > CLEAR_UNTIL);
      const middle = header.current!.offsetHeight / 2;
      setIsOnDark(
        [...document.querySelectorAll("[data-hero], [data-dark-section]")].some((section) => {
          const { top, bottom } = section.getBoundingClientRect();
          return top <= middle && bottom > middle;
        }),
      );
    };
    look();
    window.addEventListener("scroll", look, { passive: true });
    // Another list of cars, or something that loads late, moves the sections without any scrolling.
    const observer = new ResizeObserver(look);
    observer.observe(document.body);
    return () => {
      window.removeEventListener("scroll", look);
      observer.disconnect();
    };
  }, [pathname]);

  useEffect(() => {
    if (!open) return;
    const isInside = (target: EventTarget | null) => (target as Element | null)?.closest?.(`[data-menu="${open}"]`) != null;
    const onPointerDown = ({ target }: PointerEvent) => {
      if (!isInside(target)) setOpen(null);
    };
    const onKeyDown = ({ key }: KeyboardEvent) => {
      if (key !== "Escape") return;
      if (isInside(document.activeElement)) header.current?.querySelector<HTMLElement>(`[aria-controls="${flyoutId(open)}"]`)?.focus();
      setOpen(null);
    };
    document.addEventListener("pointerdown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [open]);

  const closeBehind = ({ relatedTarget }: FocusEvent) => {
    if (open && relatedTarget && !relatedTarget.closest(`[data-menu="${open}"]`)) setOpen(null);
  };

  const isReady = isScrolled !== undefined;
  return (
    <header
      ref={header}
      onBlur={closeBehind}
      className="site-header"
      data-live={isReady ? "" : undefined}
      data-scrolled={isScrolled ? "" : undefined}
      data-dark={isOnDark ? "" : undefined}
    >
      <MenusContext value={{ open, setOpen, isReady }}>
        <div className="glass-bar">
          <GlassLens />
          {children}
        </div>
      </MenusContext>
    </header>
  );
}
