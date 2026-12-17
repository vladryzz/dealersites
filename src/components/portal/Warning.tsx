import type { StepTone } from "@/portal/status";
import { Status } from "./Status";

/** Something for the owner or a dealer to know or do, with the state in a pill. */
export function Warning({ label, tone = "failed", note, what, todo }: {
  label: string;
  tone?: StepTone;
  /** Beside the pill: since when, for example. */
  note?: string;
  what: string;
  todo: string;
}) {
  return (
    <section aria-label={label} className="max-w-3xl rounded-xl border border-line bg-surface p-5 sm:p-6">
      <p className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <Status tone={tone} label={label} />
        {note && <span className="text-ink-2 tabular-nums">{note}</span>}
      </p>
      <p className="mt-3 font-medium text-pretty">{what}</p>
      <p className="mt-1 text-pretty break-words text-ink-2">{todo}</p>
    </section>
  );
}
