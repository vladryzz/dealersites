"use client";

import { type ReactNode, useEffect, useState } from "react";

/** The header turns white before the words of the page reach it. */
const CLEAR_UNTIL = 60;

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
