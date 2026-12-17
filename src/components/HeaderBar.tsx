"use client";

import { type ReactNode, useEffect, useState } from "react";

/** The veil under the clear header gets lighter further down: white text on a white picture has 4.5:1 up to here. */
const CLEAR_UNTIL = 40;

/** Says in its attributes whether the page is scrolled. The look is in globals.css. */
export function HeaderBar({ children }: { children: ReactNode }) {
  /** Undefined until the script runs. */
  const [isScrolled, setIsScrolled] = useState<boolean>();

  useEffect(() => {
    const look = () => setIsScrolled(window.scrollY > CLEAR_UNTIL);
    look();
    window.addEventListener("scroll", look, { passive: true });
    return () => window.removeEventListener("scroll", look);
  }, []);

  return (
    <header className="site-header" data-live={isScrolled === undefined ? undefined : ""} data-scrolled={isScrolled ? "" : undefined}>
      {children}
    </header>
  );
}
