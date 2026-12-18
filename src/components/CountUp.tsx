"use client";

import { useEffect, useRef, useState } from "react";
import { useSeen } from "./useSeen";

const DURATION_MS = 1400;

const written = (n: number) => n.toLocaleString("en-US");

/** A number that counts up once, when it is scrolled into sight. The page arrives with the final one, which is also what a screen reader reads. */
export function CountUp({ value, suffix = "" }: { value: number; suffix?: string }) {
  const box = useRef<HTMLSpanElement>(null);
  const seen = useSeen(box);
  const [shown, setShown] = useState(value);

  useEffect(() => {
    if (!seen) return;
    let frame = 0;
    const start = performance.now();
    const step = (now: number) => {
      const t = Math.min(1, Math.max(0, (now - start) / DURATION_MS));
      setShown(Math.round(value * (1 - (1 - t) ** 4))); // fast, then slowly to a stop
      if (t < 1) frame = requestAnimationFrame(step);
    };
    frame = requestAnimationFrame(step);
    return () => cancelAnimationFrame(frame);
  }, [seen, value]);

  const final = written(value) + suffix;
  return (
    <span ref={box} className="relative inline-block tabular-nums">
      {/* Keeps the width of the final number, so nothing beside it moves. */}
      <span className={seen === null ? "" : "opacity-0"}>{final}</span>
      {seen !== null && (
        <span aria-hidden className="absolute inset-0 text-left">
          {written(seen ? shown : 0)}
          {suffix && <span className={`transition-opacity duration-300 ${seen && shown === value ? "" : "opacity-0"}`}>{suffix}</span>}
        </span>
      )}
    </span>
  );
}
