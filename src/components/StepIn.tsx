"use client";

import { type ReactNode, useRef } from "react";
import { useSeen } from "./useSeen";

/** A list whose entries step in one after another once it is scrolled into sight. See .step-list in globals.css. */
export function StepIn({ children, className = "" }: { children: ReactNode; className?: string }) {
  const list = useRef<HTMLUListElement>(null);
  const seen = useSeen(list);
  return (
    <ul ref={list} data-seen={seen ?? undefined} className={`step-list ${className}`}>
      {children}
    </ul>
  );
}
