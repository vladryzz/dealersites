import { useEffect, useRef } from "react";

const QUESTION = "Leave this page? What you entered will be lost.";
/** Marks the extra history entry that catches the Back button. */
const MARK = "unsentApplication";

/** While `active`, asks once before a reload, a closed tab, a link or the Back button throws the entries away. */
export function useLeaveWarning(active: boolean): void {
  /** The part after # in the page's address when the extra entry was made. Null while there is none. */
  const guardedHash = useRef<string | null>(null);
  /** The shopper said yes to our question, so the browser's next one is left out. Only that one: the page may yet stay. */
  const hasAgreed = useRef(false);

  useEffect(() => {
    const onBeforeUnload = (event: BeforeUnloadEvent) => {
      if (!hasAgreed.current) event.preventDefault();
      hasAgreed.current = false;
    };

    // Every link inside the site loads a new page from here (see middleware.ts). Next's router would do that too, but
    // it counts the page as left at once: if the page stays after all, the form would be sent to the link's address. So
    // the browser follows the link itself. In the capture phase this runs before Next's router, which then lets it be.
    // We ask ourselves because iPhones never show the browser's question.
    const onClick = (event: MouseEvent) => {
      const link = (event.target as Element | null)?.closest?.("a[href]") as HTMLAnchorElement | null;
      if (!link || (link.target && link.target !== "_self") || link.hasAttribute("download") || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
      const url = new URL(link.href);
      if (url.origin !== location.origin) return; // a phone link stays here, and any other unloads the page
      if (url.pathname === location.pathname && url.search === location.search && url.hash) return;
      event.preventDefault();
      if (active && !window.confirm(QUESTION)) return;
      hasAgreed.current = active;
      location.assign(url);
    };

    // The search in the header is a form, not a link.
    const onSubmit = (event: SubmitEvent) => {
      if (!(event.target as Element).matches('[role="search"]')) return;
      if (active && !window.confirm(QUESTION)) event.preventDefault();
      else hasAgreed.current = active;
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
      hasAgreed.current = active;
      history.back();
    };
    window.addEventListener("popstate", onPopState);
    document.addEventListener("click", onClick, true);
    document.addEventListener("submit", onSubmit, true);

    if (active) {
      if (history.state?.[MARK]) guardedHash.current ??= location.hash;
      else pushGuard();
      window.addEventListener("beforeunload", onBeforeUnload);
    }
    return () => {
      window.removeEventListener("popstate", onPopState);
      window.removeEventListener("beforeunload", onBeforeUnload);
      document.removeEventListener("click", onClick, true);
      document.removeEventListener("submit", onSubmit, true);
    };
  }, [active]);
}
