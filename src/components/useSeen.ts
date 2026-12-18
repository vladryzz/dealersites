"use client";

import { type RefObject, useEffect, useState } from "react";

/**
 * Whether something that starts below the window has been scrolled into sight. Null means that nothing should move:
 * on the server, without JavaScript, with reduced motion, and for what is in sight when the page opens.
 */
export function useSeen(ref: RefObject<HTMLElement | null>): boolean | null {
  const [seen, setSeen] = useState<boolean | null>(null);
  useEffect(() => {
    const element = ref.current!;
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    if (element.getBoundingClientRect().top < window.innerHeight) return;
    setSeen(false);
    const observer = new IntersectionObserver(
      (entries) => {
        // Also when somebody jumps past it, for example with the End key.
        if (!entries.some((entry) => entry.isIntersecting || entry.boundingClientRect.top < 0)) return;
        setSeen(true);
        observer.disconnect();
      },
      // Measured on the window, not on the element: a long list on a phone never has much of itself in sight.
      { rootMargin: "0px 0px -15%" },
    );
    observer.observe(element);
    return () => observer.disconnect();
  }, [ref]);
  return seen;
}
