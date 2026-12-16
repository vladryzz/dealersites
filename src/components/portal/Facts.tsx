import type { ReactNode } from "react";

export type Fact = [label: string, value: ReactNode];

/** Names and values in two columns. A value that is missing says so. */
export function Facts({ facts }: { facts: Fact[] }) {
  return (
    <dl className="mt-2 space-y-1.5">
      {facts.map(([label, value]) => (
        <div key={label} className="grid grid-cols-[7.5rem_1fr] gap-4 sm:grid-cols-[2fr_5fr]">
          <dt className="text-ink-2">{label}</dt>
          <dd className={`wrap-anywhere tabular-nums ${value ? "" : "text-ink-2"}`}>{value || "Not given"}</dd>
        </div>
      ))}
    </dl>
  );
}
