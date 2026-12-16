import { useEffect } from "react";

const QUESTION = "Leave this page? What you entered will be lost.";
/** Marks the extra history entry that catches the Back button. */
const MARK = "unsentApplication";

/** While `active`, asks before a reload, a closed tab, a link or the Back button throws the entries away. */
export function useLeaveWarning(active: boolean): void {
  useEffect(() => {
    if (!active) return;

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

    // The Back button first returns to this same page, from an entry made for that.
    const { hash } = location;
    const pushGuard = () => history.pushState({ ...history.state, [MARK]: true }, "");
    if (!history.state?.[MARK]) pushGuard();
    const onPopState = () => {
      if (history.state?.[MARK] || location.hash !== hash) return;
      if (!window.confirm(QUESTION)) return pushGuard();
      window.removeEventListener("popstate", onPopState);
      window.removeEventListener("beforeunload", onBeforeUnload);
      history.back();
    };

    window.addEventListener("beforeunload", onBeforeUnload);
    window.addEventListener("popstate", onPopState);
    document.addEventListener("click", onClick, true);
    return () => {
      window.removeEventListener("beforeunload", onBeforeUnload);
      window.removeEventListener("popstate", onPopState);
      document.removeEventListener("click", onClick, true);
    };
  }, [active]);
}
