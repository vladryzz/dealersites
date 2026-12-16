"use client";

import { useEffect, useRef } from "react";

const SIGNS_OF_LIFE = ["pointerdown", "pointermove", "keydown", "wheel", "scroll", "touchstart"];
const CHECK_EVERY_MS = 15_000;

/**
 * Calls `onIdle` once nobody has touched the page for `limitMs`. Goes by the clock, not by a timer alone:
 * timers stand still while a computer sleeps, and the movement that wakes it must not count as activity.
 */
export function useIdle(isActive: boolean, limitMs: number, onIdle: () => void) {
  const latest = useRef(onIdle);
  useEffect(() => {
    latest.current = onIdle;
  });
  useEffect(() => {
    if (!isActive) return;
    let last = Date.now();
    const isOver = () => Date.now() - last >= limitMs;
    const check = () => isOver() && latest.current();
    const onLife = () => (isOver() ? latest.current() : (last = Date.now()));
    const timer = setInterval(check, CHECK_EVERY_MS);
    document.addEventListener("visibilitychange", check);
    for (const name of SIGNS_OF_LIFE) window.addEventListener(name, onLife, { capture: true, passive: true });
    return () => {
      clearInterval(timer);
      document.removeEventListener("visibilitychange", check);
      for (const name of SIGNS_OF_LIFE) window.removeEventListener(name, onLife, { capture: true });
    };
  }, [isActive, limitMs]);
}
