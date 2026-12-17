import type { DealerOverview } from "@/portal/figures";
import { formatTime } from "@/portal/format";
import type { StepTone } from "@/portal/status";
import type { ImportState } from "@/watch/attention";
import { Status } from "./Status";

const LOOKS: Record<ImportState, { tone: StepTone; label: string }> = {
  ok: { tone: "done", label: "Worked" },
  failed: { tone: "failed", label: "Failed" },
  overdue: { tone: "failed", label: "Overdue" },
  never: { tone: "failed", label: "Never ran" },
  "old-file": { tone: "failed", label: "Old file" },
};

type Props = { overview: Pick<DealerOverview, "dealer" | "importState" | "lastImport" | "lastGoodImport" | "lastFile">; now: Date };

/** How the last import went and when. If not well, also how old the cars on the website are. */
export function ImportStatus({ overview: { dealer, importState, lastImport, lastGoodImport, lastFile }, now }: Props) {
  const time = (date: Date) => formatTime(date, dealer.timeZone, now);
  const isOk = importState === "ok";
  const lastGood = lastGoodImport ? `Last good one: ${time(lastGoodImport)}` : "None worked so far";
  return (
    <span className="inline-flex flex-wrap items-center gap-x-3 gap-y-1">
      <Status {...LOOKS[importState]} />
      {lastImport && <span className="tabular-nums">{time(lastImport)}</span>}
      {!isOk && lastImport && (
        <span className="text-ink-2 tabular-nums">{importState === "old-file" && lastFile ? `DealerCenter's file: ${time(lastFile)}` : lastGood}</span>
      )}
    </span>
  );
}
