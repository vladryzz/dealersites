"use client";

import { type ReactNode, useEffect, useRef } from "react";

/** One row that slides sideways on a phone, as far as it takes to see the current tab. `current` changes with it. */
export function TabRow({ current, children }: { current: string; children: ReactNode }) {
  const row = useRef<HTMLUListElement>(null);

  useEffect(() => {
    const list = row.current!;
    const tab = list.querySelector("[aria-current]")!.getBoundingClientRect();
    const { left, right } = list.getBoundingClientRect();
    const edge = 20; // the page's margin
    if (tab.right > right - edge) list.scrollLeft += tab.right - right + edge;
    else if (tab.left < left + edge) list.scrollLeft += tab.left - left - edge;
  }, [current]);

  return (
    // The padding leaves room for the focus ring, which the sliding would cut off.
    <ul ref={row} className="-mx-5 -my-2 flex scroll-px-5 gap-2 overflow-x-auto px-5 py-2 [scrollbar-width:none] sm:mx-0 sm:-ml-2 sm:flex-wrap sm:pl-2 sm:pr-0">
      {children}
    </ul>
  );
}
