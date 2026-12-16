import type { Metadata } from "next";
import Link from "next/link";
import { requireUser } from "@/auth/session";
import { ImportStatus } from "@/components/portal/ImportStatus";
import { PAGE_TITLE, Shell } from "@/components/portal/Shell";
import { Status } from "@/components/portal/Status";
import { BODY, CELL, CELL_LABEL, HEAD, HEAD_CELL, ROW_LINK, TABLE } from "@/components/portal/table";
import { dealerOverview, FIGURE_DAYS, type DealerOverview } from "@/portal/figures";
import { formatDuration } from "@/portal/format";

export const metadata: Metadata = { title: "Dealers" };

const NO_DATA = <span className="text-ink-2">No data</span>;
const needsAttention = ({ newHeldLeads, failedSteps, lateLeads, overdueDeletions, importState }: DealerOverview) =>
  newHeldLeads > 0 || failedSteps > 0 || lateLeads > 0 || overdueDeletions > 0 || importState !== "ok";

export default async function AdminPage() {
  const user = await requireUser("OWNER");
  const now = new Date();
  const dealers = await dealerOverview(now);
  const troubled = dealers.filter(needsAttention).length;
  const number = `${CELL} lg:text-right tabular-nums`;
  return (
    <Shell user={user}>
      <h1 className={PAGE_TITLE}>
        {troubled === 0 ? "All dealers are running fine" : `${troubled} ${troubled === 1 ? "dealer needs" : "dealers need"} attention`}
      </h1>
      <p className="mt-1 text-ink-2">Leads of the last {FIGURE_DAYS} days. “Not finished” counts leads of any age, “Refused” counts forms of the last 24 hours.</p>
      <table className={`${TABLE} mt-6`}>
        <thead className={HEAD}>
          <tr>
            <th scope="col" className={HEAD_CELL}>Dealer</th>
            {["Leads", "Held", "Refused", "Typical reply", "Answered in 30 s", "Failed steps", "Not finished"].map((name) => (
              <th key={name} scope="col" className={`${HEAD_CELL} text-right`}>{name}</th>
            ))}
            <th scope="col" className={HEAD_CELL}>Last inventory import</th>
          </tr>
        </thead>
        <tbody className={BODY}>
          {dealers.map((row) => (
            <tr
              key={row.dealer.slug}
              className="relative transition-colors hover:bg-well max-lg:grid max-lg:grid-cols-2 max-lg:gap-x-4 max-lg:gap-y-3 max-lg:py-4 max-lg:not-first:border-t max-lg:not-first:border-line"
            >
              <th scope="row" className={`${CELL} font-semibold max-lg:col-span-2`}>
                <Link href={`/admin/dealers/${row.dealer.slug}`} prefetch={false} className={ROW_LINK}>{row.dealer.name}</Link>
                {row.overdueDeletions > 0 && (
                  <span className="mt-1 block font-normal">
                    <Status tone="failed" label={`Deletions overdue: ${row.overdueDeletions}`} />
                  </span>
                )}
              </th>
              <td className={number}>
                <span className={`${CELL_LABEL} block`}>Leads</span>
                {row.leads}
              </td>
              <td className={number}>
                <span className={`${CELL_LABEL} block`}>Held</span>
                {row.newHeldLeads === 0 ? row.heldLeads : <Status tone="held" label={`${row.heldLeads}, ${row.newHeldLeads} in last 24 h`} />}
              </td>
              <td className={number}>
                <span className={`${CELL_LABEL} block`}>Refused</span>
                {row.refusedForms.toLocaleString("en-US")}
              </td>
              <td className={number}>
                <span className={`${CELL_LABEL} block`}>Typical reply</span>
                {row.medianReplyMs === null ? NO_DATA : formatDuration(row.medianReplyMs)}
              </td>
              <td className={number}>
                <span className={`${CELL_LABEL} block`}>Answered in 30 s</span>
                {row.withinPercent === null ? NO_DATA : `${row.withinPercent}%`}
              </td>
              <td className={number}>
                <span className={`${CELL_LABEL} block`}>Failed steps</span>
                {row.leads === 0 ? NO_DATA : row.failedSteps === 0 ? 0 : <Status tone="failed" label={String(row.failedSteps)} />}
              </td>
              <td className={number}>
                <span className={`${CELL_LABEL} block`}>Not finished</span>
                {row.lateLeads === 0 ? 0 : <Status tone="late" label={String(row.lateLeads)} />}
              </td>
              <td className={`${CELL} max-lg:col-span-2`}>
                <span className={`${CELL_LABEL} block`}>Last inventory import</span>
                <ImportStatus overview={row} now={now} />
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </Shell>
  );
}
