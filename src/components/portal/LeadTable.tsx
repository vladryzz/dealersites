import Link from "next/link";
import { vehicleTitle } from "@/inventory/format";
import { oneLine, tradeDetails } from "@/leads/details";
import { formatTime, LEAD_TYPES } from "@/portal/format";
import type { ListedLead } from "@/portal/leads";
import { stepStates, type StepTone } from "@/portal/status";
import { Status } from "./Status";
import { BODY, CELL, CELL_LABEL, HEAD, HEAD_CELL, ROW_LINK, TABLE } from "./table";

/** The car a lead is about, as one line. Empty if there is none. */
export function leadCar(lead: Pick<ListedLead, "type" | "tradeInfo" | "vehicle">): string {
  const trade = tradeDetails(lead);
  if (trade) return oneLine(`${trade.year} ${trade.make} ${trade.model}`);
  return lead.vehicle ? oneLine(vehicleTitle(lead.vehicle)) : "";
}

export function LeadTable({ leads, timeZone, now }: { leads: ListedLead[]; timeZone: string; now: Date }) {
  return (
    <table className={TABLE}>
      <thead className={HEAD}>
        <tr>
          {["Received", "Name", "Type", "Car"].map((name) => (
            <th key={name} scope="col" className={HEAD_CELL}>
              {name}
            </th>
          ))}
          <th scope="col" className={`${HEAD_CELL} text-right lg:pr-10`}>
            Replied in
          </th>
          <th scope="col" className={HEAD_CELL}>
            DealerCenter
          </th>
          <th scope="col" className={HEAD_CELL}>
            Alert email
          </th>
        </tr>
      </thead>
      <tbody className={BODY}>
        {leads.map((lead) => {
          const [reply, crm, alert] = stepStates(lead, now);
          const car = leadCar(lead);
          // On a phone only trouble is worth a line.
          const step = (tone: StepTone) => `${CELL} ${tone === "done" || tone === "waiting" ? "max-lg:hidden" : ""}`;
          return (
            <tr
              key={lead.id}
              className="relative transition-colors hover:bg-well max-lg:flex max-lg:flex-wrap max-lg:items-baseline max-lg:gap-x-3 max-lg:gap-y-1.5 max-lg:py-4 max-lg:not-first:border-t max-lg:not-first:border-line"
            >
              <td className={`${CELL} whitespace-nowrap text-ink-2 tabular-nums max-lg:order-2 max-lg:text-sm`}>
                {formatTime(lead.createdAt, timeZone, now)}
              </td>
              <th scope="row" className={`${CELL} min-w-0 font-semibold wrap-anywhere max-lg:order-1 max-lg:grow max-lg:basis-0`}>
                <Link href={`/portal/leads/${lead.id}`} prefetch={false} className={ROW_LINK}>
                  {oneLine(`${lead.firstName} ${lead.lastName}`)}
                </Link>
              </th>
              <td className={`${CELL} max-lg:order-3 max-lg:basis-full`}>
                {LEAD_TYPES[lead.type]}
                {car && <span className="text-ink-2 wrap-anywhere lg:hidden">, {car}</span>}
              </td>
              <td className={`${CELL} wrap-anywhere max-lg:hidden`}>{car}</td>
              <td className={`${CELL} max-lg:order-4 max-lg:basis-full lg:pr-10 lg:text-right`}>
                <span className={CELL_LABEL}>{reply.tone === "done" ? "Replied in " : "Reply: "}</span>
                {reply.tone === "done" ? <span className="tabular-nums max-lg:text-ink-2">{reply.label}</span> : <Status {...reply} />}
              </td>
              <td className={`${step(crm.tone)} max-lg:order-5 max-lg:basis-full`}>
                <span className={CELL_LABEL}>DealerCenter: </span>
                <Status {...crm} />
              </td>
              <td className={`${step(alert.tone)} max-lg:order-6 max-lg:basis-full`}>
                <span className={CELL_LABEL}>Alert email: </span>
                <Status {...alert} />
              </td>
            </tr>
          );
        })}
      </tbody>
    </table>
  );
}
