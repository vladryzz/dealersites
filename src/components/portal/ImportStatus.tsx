import type { DealerOverview } from "@/portal/figures";
import { formatTime } from "@/portal/format";
import type { StepTone } from "@/portal/status";
import type { ImportState } from "@/watch/attention";
import { gapsText } from "@/watch/troubles";
import { skippedText, waitingText } from "./skipped-text";
import { Status } from "./Status";

const LOOKS: Record<ImportState, { tone: StepTone; label: string }> = {
  ok: { tone: "done", label: "Worked" },
  failed: { tone: "failed", label: "Failed" },
  overdue: { tone: "failed", label: "Overdue" },
  never: { tone: "failed", label: "Never ran" },
  "old-file": { tone: "failed", label: "Old file" },
};

/** More of them stand on the dealer's own page. */
const SHOWN_ROWS = 3;

type Props = { overview: Pick<DealerOverview, "dealer" | "importState" | "importGaps" | "skippedRows" | "lastImport" | "lastGoodImport" | "lastFile">; now: Date };

/** How the last import went and when. If not well, also how old the cars on the website are. */
export function ImportStatus({ overview: { dealer, importState, importGaps, skippedRows, lastImport, lastGoodImport, lastFile }, now }: Props) {
  const time = (date: Date) => formatTime(date, dealer.timeZone, now);
  const isOk = importState === "ok";
  const lastGood = lastGoodImport ? `Last good one: ${time(lastGoodImport)}` : "None worked so far";
  return (
    <span className="inline-flex flex-wrap items-center gap-x-3 gap-y-1">
      {isOk && importGaps ? <Status tone={importGaps.isSerious ? "failed" : "held"} label="Check this" /> : <Status {...LOOKS[importState]} />}
      {lastImport && <span className="tabular-nums">{time(lastImport)}</span>}
      {isOk && importGaps && <span className="basis-full text-ink-2 text-pretty">{gapsText(importGaps)}</span>}
      {isOk && importGaps && importGaps.waiting > 0 && <span className="basis-full text-ink-2 text-pretty">{waitingText(importGaps.waiting)}</span>}
      {skippedRows.length > 0 && (
        <span className="basis-full text-sm text-ink-2">
          {skippedRows.slice(0, SHOWN_ROWS).map((row) => (
            <span key={row.line} className="block wrap-anywhere">{skippedText(row)}</span>
          ))}
          {skippedRows.length > SHOWN_ROWS && <span className="block">and {skippedRows.length - SHOWN_ROWS} more, on the dealer&apos;s page</span>}
        </span>
      )}
      {!isOk && lastImport && (
        <span className="text-ink-2 tabular-nums">{importState === "old-file" && lastFile ? `DealerCenter's file: ${time(lastFile)}` : lastGood}</span>
      )}
    </span>
  );
}
