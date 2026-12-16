import { useCallback, useEffect, useRef } from "react";
import { openedAt } from "@/leads/form";
import { FORM_OPEN_MS } from "@/leads/limits";

/** Well before the server would call it too old, also if this computer's clock is some hours off. */
const STALE_MS = FORM_OPEN_MS.max / 2;
const isStale = (token: string) => token !== "" && !(Math.abs(Date.now() - openedAt(token)) < STALE_MS);

/** How long a form that is being sent waits for a new token. After that it goes with the old one, and is held. */
const PATIENCE_MS = 5_000;
/** On top of the server's shortest time: the servers' clocks differ a little. */
const MARGIN_MS = 500;
const wait = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/** Empty if the answer isn't a token. Fails if there is none within PATIENCE_MS. */
async function freshToken(): Promise<string> {
  const request = new AbortController();
  const timer = setTimeout(() => request.abort(), PATIENCE_MS);
  try {
    const response = await fetch("/api/form-token", { cache: "no-store", signal: request.signal });
    const token = response.ok ? await response.text() : "";
    return /^[0-9a-z]+\.[\w-]{43}$/.test(token) ? token : "";
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Keeps the token of a form that stays open overnight or comes back with the Back button fresh. Returns
 * the function that gives the token to send.
 */
export function useFormToken(initial: string): () => Promise<string> {
  const token = useRef(initial);
  /** A new token counts as too new at first. */
  const usableAt = useRef(0);
  const fetching = useRef<Promise<void>>(undefined);

  const refresh = useCallback(() => {
    fetching.current ??= freshToken()
      .then((fresh) => {
        if (!fresh) return;
        token.current = fresh;
        usableAt.current = Date.now() + FORM_OPEN_MS.min + MARGIN_MS;
      })
      .catch(() => {}) // no answer: the next chance is when the form is sent
      .finally(() => (fetching.current = undefined));
    return fetching.current;
  }, []);

  useEffect(() => {
    const refreshIfStale = () => {
      if (isStale(token.current)) void refresh();
    };
    const onPageShow = ({ persisted }: PageTransitionEvent) => {
      if (persisted) void refresh();
    };
    refreshIfStale(); // an old copy of the page
    document.addEventListener("visibilitychange", refreshIfStale);
    window.addEventListener("pageshow", onPageShow);
    return () => {
      document.removeEventListener("visibilitychange", refreshIfStale);
      window.removeEventListener("pageshow", onPageShow);
    };
  }, [refresh]);

  return useCallback(async () => {
    await (fetching.current ?? (isStale(token.current) && refresh()));
    const early = usableAt.current - Date.now();
    if (early > 0) await wait(Math.min(early, FORM_OPEN_MS.min + MARGIN_MS));
    return token.current;
  }, [refresh]);
}
