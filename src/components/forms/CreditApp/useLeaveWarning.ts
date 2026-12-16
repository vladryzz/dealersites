import { useEffect, useRef } from "react";

const QUESTION = "Leave this page? What you entered will be lost.";
/** Marks the extra history entry that catches the Back button. */
const MARK = "unsentApplication";

/** While `active`, asks before a reload, a closed tab, a link or the Back button throws the entries away. */
export function useLeaveWarning(active: boolean): void {
  /** The part after # in the page's address when the extra entry was made. Null while there is none. */
  const guardedHash = useRef<string | null>(null);

  useEffect(() => {
    const onBeforeUnload = (event: BeforeUnloadEvent) => event.preventDefault();

    // Links inside the site don't unload the page. In the capture phase this runs before Next's router.
    const onClick = (event: MouseEvent) => {
      const link = (event.target as Element | null)?.closest?.("a[href]") as HTMLAnchorElement | null;
      if (!link || link.target === "_blank" || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
      const url = new URL(link.href);
      if (url.origin !== location.origin) return; // a phone link stays here, and any other unloads the page
      if (url.pathname === location.pathname && url.hash) return;
      if (window.confirm(QUESTION)) return;
      event.preventDefault();
      event.stopPropagation();
    };

    // The Back button first returns to this same page, from an entry made for that. Once there is
    // nothing left to lose, it goes one further by itself.
    const pushGuard = () => {
      history.pushState({ ...history.state, [MARK]: true }, "");
      guardedHash.current = location.hash;
    };
    const onPopState = () => {
      if (history.state?.[MARK] || location.hash !== guardedHash.current) return;
      if (active && !window.confirm(QUESTION)) return pushGuard();
      guardedHash.current = null;
      window.removeEventListener("beforeunload", onBeforeUnload);
      history.back();
    };
    window.addEventListener("popstate", onPopState);

    if (active) {
      if (history.state?.[MARK]) guardedHash.current ??= location.hash;
      else pushGuard();
      window.addEventListener("beforeunload", onBeforeUnload);
      document.addEventListener("click", onClick, true);
    }
    return () => {
      window.removeEventListener("popstate", onPopState);
      window.removeEventListener("beforeunload", onBeforeUnload);
      document.removeEventListener("click", onClick, true);
    };
  }, [active]);
}
