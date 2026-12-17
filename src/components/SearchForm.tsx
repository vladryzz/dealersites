import { Search } from "lucide-react";
import { type InventoryFilter, MAX_SEARCH } from "@/inventory/filters";

/**
 * A plain form: the browser asks for /?q=…#cars and the server answers, also without JavaScript. A new search
 * keeps the sorting but looks in all types; the types under "For sale now" then narrow what it found.
 */
export function SearchForm({ filter: { q, sort }, className = "" }: { filter: InventoryFilter; className?: string }) {
  return (
    <form
      // A new field for every search, or it would keep what was typed when a link cleared the search.
      key={q}
      action="/#cars"
      role="search"
      className={`flex items-center gap-2 rounded-[14px] bg-white p-2 pl-4 text-black focus-within:outline-2 focus-within:outline-offset-3 focus-within:outline-white sm:pl-5 ${className}`}
    >
      <Search aria-hidden className="size-5 shrink-0" strokeWidth={1.5} />
      <input
        type="search"
        name="q"
        aria-label="Search cars by make, model, trim or year"
        placeholder="Search make or model"
        defaultValue={q}
        maxLength={MAX_SEARCH}
        autoComplete="off"
        autoCorrect="off"
        spellCheck={false}
        enterKeyHint="search"
        className="h-12 min-w-0 grow bg-transparent px-1 text-[1.0625rem] outline-none placeholder:text-[#595959] [&::-webkit-search-cancel-button]:hidden"
      />
      {sort !== "newest" && <input type="hidden" name="sort" value={sort} />}
      <button
        type="submit"
        className="h-12 shrink-0 cursor-pointer rounded-[10px] bg-accent px-3.5 font-semibold text-accent-ink outline-black transition hover:bg-accent-hover motion-safe:active:scale-[.97] sm:px-5"
      >
        Search
      </button>
    </form>
  );
}
