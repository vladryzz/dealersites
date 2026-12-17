import type { ImportRun } from "@/generated/prisma/client";
import type { StoredRow } from "@/inventory/import";
import { oneLine } from "@/leads/details";
import { formatTime } from "@/portal/format";
import { skippedText, waitingText } from "./skipped-text";
import { Status } from "./Status";
import { BODY, CELL, CELL_LABEL, HEAD, HEAD_CELL, TABLE } from "./table";

const COUNTS = [["rows", "Cars in feed"], ["added", "Added"], ["updated", "Updated"], ["sold", "Sold"]] as const;

const hasGaps = ({ skippedRows, skipped, waiting, noPrice, noMileage, noPhoto }: ImportRun) =>
  [(skippedRows as StoredRow[] | null)?.length, skipped, waiting, noPrice, noMileage, noPhoto].some(Boolean);

/** What was missing in the file of a run. The rows are there to be corrected in DealerCenter. */
function Gaps({ run }: { run: ImportRun }) {
  const skippedRows = (run.skippedRows ?? []) as StoredRow[];
  const total = Math.max(run.skipped ?? 0, skippedRows.length);
  const without = ([["price", run.noPrice], ["mileage", run.noMileage], ["photo", run.noPhoto]] as const)
    .filter(([, count]) => count)
    .map(([what, count]) => `${count!.toLocaleString("en-US")} without a ${what}`);
  return (
    <>
      {without.length > 0 && <span className="mt-1 block text-sm text-ink-2">Cars {without.join(", ")}</span>}
      {!!run.waiting && <span className="mt-1 block text-sm text-ink-2">{waitingText(run.waiting)}</span>}
      {skippedRows.length > 0 && (
        <details className="mt-1 text-sm text-left">
          <summary className="cursor-pointer text-ink-2">{total === 1 ? "1 row was skipped" : `${total.toLocaleString("en-US")} rows were skipped`}</summary>
          <ul className="mt-1 text-ink-2">
            {skippedRows.map((row) => (
              <li key={row.line} className="wrap-anywhere">{skippedText(row)}</li>
            ))}
          </ul>
        </details>
      )}
    </>
  );
}

export function ImportTable({ runs, timeZone, now }: { runs: ImportRun[]; timeZone: string; now: Date }) {
  if (runs.length === 0) return <p className="text-ink-2">No import has run yet. They run every 3 hours.</p>;
  return (
    <table className={TABLE}>
      <thead className={HEAD}>
        <tr>
          <th scope="col" className={HEAD_CELL}>Started</th>
          <th scope="col" className={HEAD_CELL}>Result</th>
          {COUNTS.map(([key, name]) => (
            <th key={key} scope="col" className={`${HEAD_CELL} text-right`}>{name}</th>
          ))}
        </tr>
      </thead>
      <tbody className={BODY}>
        {runs.map((run) => (
          <tr
            key={run.id}
            className="max-lg:flex max-lg:flex-wrap max-lg:items-baseline max-lg:gap-x-4 max-lg:gap-y-1 max-lg:py-4 max-lg:not-first:border-t max-lg:not-first:border-line"
          >
            <th scope="row" className={`${CELL} font-normal whitespace-nowrap tabular-nums max-lg:basis-[45%]`}>{formatTime(run.startedAt, timeZone, now)}</th>
            <td className={`${CELL} text-pretty lg:w-1/2 ${run.ok && !hasGaps(run) ? "max-lg:grow max-lg:basis-[40%] max-lg:text-right" : "max-lg:basis-full"}`}>
              {run.ok ? <Status tone="done" label="Worked" /> : <Status tone="failed" label="Failed" />}
              <Gaps run={run} />
              {run.error && <span className="mt-1 block text-ink-2 wrap-anywhere">{oneLine(run.error)}</span>}
            </td>
            {COUNTS.map(([key, name]) => (
              <td key={key} className={`${CELL} tabular-nums lg:text-right ${run.ok ? "" : "max-lg:hidden"} max-lg:text-sm`}>
                <span className={CELL_LABEL}>{name}: </span>
                {run.ok ? run[key].toLocaleString("en-US") : ""}
              </td>
            ))}
          </tr>
        ))}
      </tbody>
    </table>
  );
}
