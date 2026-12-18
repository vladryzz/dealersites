"use client";

import { Search, X } from "lucide-react";
import { useEffect, useRef } from "react";
import { MAX_SEARCH } from "@/inventory/filters";
import { Flyout } from "./Flyout";
import { flyoutId, useMenus } from "./HeaderBar";

/** A plain form, like the one on the home page, which answers it. */
export function SearchField({ autoFocus = false }: { autoFocus?: boolean }) {
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (autoFocus) input.current?.focus();
  }, [autoFocus]);
  return (
    <form
      action="/#cars"
      role="search"
      className="flex items-center gap-2 rounded-[14px] bg-ink/7 p-1.5 pl-4 has-[input:focus-visible]:outline-1 has-[input:focus-visible]:outline-ink-2"
    >
      <input
        ref={input}
        type="search"
        name="q"
        aria-label="Search cars by make, model, trim or year"
        placeholder="Search make or model"
        maxLength={MAX_SEARCH}
        autoComplete="off"
        autoCorrect="off"
        spellCheck={false}
        enterKeyHint="search"
        className="h-11 min-w-0 grow bg-transparent text-[1.0625rem] outline-none placeholder:text-ink-2 [&::-webkit-search-cancel-button]:hidden"
      />
      <button
        type="submit"
        aria-label="Search"
        className="grid size-11 shrink-0 cursor-pointer place-items-center rounded-[10px] bg-accent text-accent-ink transition hover:bg-accent-hover motion-safe:active:scale-95"
      >
        <Search aria-hidden className="size-5" strokeWidth={1.5} />
      </button>
    </form>
  );
}

/** The magnifying glass in the bar. On phones the field is in the menu. */
export function HeaderSearch() {
  const { open, setOpen, isReady } = useMenus();
  const isOpen = open === "search";
  return (
    <div data-menu="search" className="relative max-sm:hidden">
      <button
        type="button"
        aria-label="Find a car"
        aria-expanded={isOpen}
        aria-controls={flyoutId("search")}
        onClick={() => setOpen(isOpen ? null : "search")}
        className={`bar-button w-11 ${isReady ? "" : "invisible"}`}
      >
        {isOpen ? <X aria-hidden className="size-5" strokeWidth={1.5} /> : <Search aria-hidden className="size-5" strokeWidth={1.5} />}
      </button>
      <Flyout name="search" className="-right-24 w-[26rem]">
        <SearchField autoFocus={isOpen} />
      </Flyout>
    </div>
  );
}
