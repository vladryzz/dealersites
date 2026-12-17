import { formatTime } from "@/portal/format";
import { resetDealersSecondStep } from "@/portal/owner-actions";
import type { Person } from "@/portal/people";
import { MANY_OPENINGS } from "@/watch/openings";
import { Confirm } from "./Confirm";
import { Status } from "./Status";
import { BODY, CELL, CELL_LABEL, HEAD, HEAD_CELL, TABLE } from "./table";

/** So many wrong passwords or codes within a day are more than somebody who mistypes. */
const MANY_WRONG = 10;

function SecondStep({ hasSecondStep, recoveryCodesLeft }: Person) {
  if (!hasSecondStep) return <Status tone="waiting" label="Set up at next login" />;
  return (
    <>
      <Status tone="done" label="On" />
      <span className="block text-sm text-ink-2">{recoveryCodesLeft === 1 ? "1 recovery code" : `${recoveryCodesLeft} recovery codes`} left</span>
    </>
  );
}

/** Who can sign in, for the owner. With `canReset` each row can let its person set up a new app. */
export function PeopleTable({ people, timeZone, now, canReset }: { people: Person[]; timeZone: string; now: Date; canReset: boolean }) {
  if (people.length === 0) return <p className="text-ink-2">Nobody can sign in yet.</p>;
  const number = `${CELL} tabular-nums lg:text-right`;
  return (
    <table className={TABLE}>
      <thead className={HEAD}>
        <tr>
          <th scope="col" className={HEAD_CELL}>Person</th>
          <th scope="col" className={HEAD_CELL}>Last login</th>
          <th scope="col" className={HEAD_CELL}>Second step</th>
          <th scope="col" className={`${HEAD_CELL} text-right`}>Wrong tries, 24 h</th>
          <th scope="col" className={`${HEAD_CELL} text-right`}>Applications opened, 24 h</th>
          {canReset && <th scope="col" className={HEAD_CELL}><span className="sr-only">Reset</span></th>}
        </tr>
      </thead>
      <tbody className={BODY}>
        {people.map((person) => (
          <tr key={person.id} className="align-top max-lg:grid max-lg:grid-cols-2 max-lg:gap-x-4 max-lg:gap-y-3 max-lg:py-4 max-lg:not-first:border-t max-lg:not-first:border-line">
            <th scope="row" className={`${CELL} font-semibold wrap-anywhere max-lg:col-span-2 lg:min-w-60`}>{person.email}</th>
            <td className={`${CELL} tabular-nums`}>
              <span className={`${CELL_LABEL} block`}>Last login</span>
              {person.lastLogin ? formatTime(person.lastLogin, timeZone, now) : <span className="text-ink-2">Never</span>}
            </td>
            <td className={CELL}>
              <span className={`${CELL_LABEL} block`}>Second step</span>
              <SecondStep {...person} />
            </td>
            <td className={number}>
              <span className={`${CELL_LABEL} block`}>Wrong tries, 24 h</span>
              {person.wrongTries >= MANY_WRONG ? <Status tone="late" label={String(person.wrongTries)} /> : person.wrongTries}
            </td>
            <td className={number}>
              <span className={`${CELL_LABEL} block`}>Applications opened, 24 h</span>
              {person.opened >= MANY_OPENINGS ? <Status tone="failed" label={String(person.opened)} /> : person.opened}
            </td>
            {canReset && (
              <td className={`${CELL} max-lg:col-span-2 lg:max-w-md`}>
                {person.hasSecondStep && (
                  <Confirm
                    action={resetDealersSecondStep.bind(null, person.id)}
                    label="Reset second step"
                    title={`Let ${person.email} set up a new app?`}
                    yes="Yes, reset it"
                    busy="Resetting…"
                    no="Leave it"
                  >
                    <p>
                      Until they do, their password alone is enough to set one up. So call them first on a number you know, and have them sign in
                      right away. This signs them out everywhere.
                    </p>
                  </Confirm>
                )}
              </td>
            )}
          </tr>
        ))}
      </tbody>
    </table>
  );
}
