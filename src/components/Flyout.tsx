"use client";

import { type ReactNode, useEffect, useState } from "react";
import { flyoutId, useMenus } from "./HeaderBar";

/** A panel of glass that grows out of the menu bar. Its content is in the page from the first time it opens. */
export function Flyout({ name, className = "", children }: { name: string; className?: string; children: ReactNode }) {
  const { open, setOpen } = useMenus();
  const isOpen = open === name;
  const [wasOpen, setWasOpen] = useState(false);
  useEffect(() => {
    if (isOpen) setWasOpen(true);
  }, [isOpen]);

  return (
    <div
      id={flyoutId(name)}
      data-open={isOpen ? "" : undefined}
      className={`flyout ${className}`}
      onClick={({ target }) => {
        if ((target as Element).closest("a")) setOpen(null);
      }}
    >
      <div className="glass-panel">
        <span aria-hidden className="glass" />
        <div className="glass-content">{(isOpen || wasOpen) && children}</div>
      </div>
    </div>
  );
}
