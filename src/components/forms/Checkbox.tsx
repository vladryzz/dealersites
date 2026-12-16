import { Check } from "lucide-react";
import type { InputHTMLAttributes } from "react";

/** The box only. Its label belongs beside it, in a `flex gap-3` row. */
export function Checkbox(props: Omit<InputHTMLAttributes<HTMLInputElement>, "type" | "className">) {
  return (
    <div className="relative mt-0.5 size-5 shrink-0">
      <input
        {...props}
        type="checkbox"
        className="peer block size-5 cursor-pointer appearance-none rounded-md border border-line-strong bg-surface transition-colors checked:border-ink checked:bg-ink hover:border-ink aria-invalid:border-bad"
      />
      <Check
        aria-hidden
        className="pointer-events-none absolute inset-0.5 size-4 text-bg opacity-0 peer-checked:opacity-100"
        strokeWidth={2.5}
      />
    </div>
  );
}
