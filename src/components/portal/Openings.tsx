import type { AccessPart } from "@/generated/prisma/client";
import { formatTime } from "@/portal/format";

const PARTS: Record<AccessPart, string> = { DETAILS: "Details", ID_SCAN: "ID scan", SSN: "Social Security number" };

type Opening = { id: string; part: AccessPart; at: Date; user: { email: string } };

/** Who opened an application and when, latest first. As of when the page was loaded. */
export function Openings({ openings, all, timeZone, now }: { openings: Opening[]; all: number; timeZone: string; now: Date }) {
  return (
    <div className="mt-6 border-t border-line pt-4">
      <h3 className="font-semibold">Opened by</h3>
      {openings.length === 0 ? (
        <p className="mt-1 text-ink-2">Nobody yet.</p>
      ) : (
        <ul className="mt-2 space-y-2 sm:space-y-1.5">
          {openings.map(({ id, part, at, user }) => (
            <li key={id} className="flex flex-wrap justify-between gap-x-4">
              <span className="wrap-anywhere">{user.email}</span>
              <span className="text-ink-2 tabular-nums">{PARTS[part]}, {formatTime(at, timeZone, now).replace(/^(Today|Yesterday)/, (day) => day.toLowerCase())}</span>
            </li>
          ))}
        </ul>
      )}
      {all > openings.length && <p className="mt-2 text-ink-2">And {(all - openings.length).toLocaleString("en-US")} earlier.</p>}
    </div>
  );
}
