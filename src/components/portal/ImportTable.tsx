import type { ImportRun } from "@/generated/prisma/client";
import { oneLine } from "@/leads/details";
import { formatTime } from "@/portal/format";
import { Status } from "./Status";
import { BODY, CELL, CELL_LABEL, HEAD, HEAD_CELL, TABLE } from "./table";

const COUNTS = [["rows", "Cars in feed"], ["added", "Added"], ["updated", "Updated"], ["sold", "Sold"]] as const;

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
            <td className={`${CELL} text-pretty lg:w-1/2 ${run.ok ? "max-lg:grow max-lg:basis-[40%] max-lg:text-right" : "max-lg:basis-full"}`}>
              {run.ok ? <Status tone="done" label="Worked" /> : <Status tone="failed" label="Failed" />}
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
