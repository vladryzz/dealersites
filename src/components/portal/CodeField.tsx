"use client";

import { CONTROL, FieldFrame } from "../forms/Field";

/** For the six digits. Phones show their number keys, and some fill the code in by themselves. */
export function CodeField({ label }: { label: string }) {
  return (
    <FieldFrame id="code" label={label}>
      <input
        id="code"
        name="code"
        required
        inputMode="numeric"
        autoComplete="one-time-code"
        // Apps show "123 456".
        maxLength={7}
        pattern="\s*\d\s*(\d\s*){5}"
        title="Six digits"
        className={`${CONTROL} h-12 tracking-[0.2em] tabular-nums`}
      />
    </FieldFrame>
  );
}
