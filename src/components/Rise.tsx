"use client";

import { type ReactNode, useRef } from "react";
import { useSeen } from "./useSeen";

/** Rises into place once, when it is scrolled into sight. See .rise in globals.css. */
export function Rise({ as: Tag = "div", className = "", children }: { as?: "div" | "li"; className?: string; children: ReactNode }) {
  const box = useRef<HTMLDivElement & HTMLLIElement>(null);
  const seen = useSeen(box);
  return (
    <Tag ref={box} data-seen={seen ?? undefined} className={`rise ${className}`}>
      {children}
    </Tag>
  );
}
