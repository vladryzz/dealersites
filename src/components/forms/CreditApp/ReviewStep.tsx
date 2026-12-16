import Link from "next/link";
import { type CreditStep, HOUSING, TIME, WORK_STATUS } from "@/credit/schema";
import { FIELD_GRID } from "../Field";
import { type Draft, hasJob, type StepProps } from "./draft";
import { CheckField, TextField } from "./fields";

type Row = [label: string, value: string];

const labelOf = (options: Record<string, string>, value: string) => options[value] ?? "";
/** Only the last four digits. They are checked before this is shown. */
const lastFour = (ssn: string) => `•••-••-${ssn.replace(/\D/g, "").slice(-4)}`;

function sectionsOf(draft: Draft): { step: CreditStep; rows: Row[] }[] {
  const license: Row[] = draft.noLicense
    ? [["Driver's license", "I don't have one"]]
    : [
        ["License number", draft.licenseNumber],
        ["License state", draft.licenseState],
        ["License expires", draft.licenseExpires],
      ];
  const job: Row[] = hasJob(draft) ? [["Time there", labelOf(TIME, draft.timeAtJob)], [draft.workStatus === "SELF_EMPLOYED" ? "Business" : "Employer", draft.employer]] : [];
  return [
    {
      step: "you",
      rows: [
        ["Name", `${draft.firstName} ${draft.lastName}`],
        ["Phone", draft.phone],
        ["Email", draft.email],
        ["Date of birth", draft.dob],
      ],
    },
    {
      step: "home",
      rows: [
        ["Address", `${draft.street}, ${draft.city}, ${draft.state} ${draft.zip}`],
        ["Housing", labelOf(HOUSING, draft.housing)],
        ["Time there", labelOf(TIME, draft.timeAtAddress)],
      ],
    },
    { step: "id", rows: [["ID photo", draft.scan ? "Added" : ""], ...license] },
    { step: "work", rows: [["Work status", labelOf(WORK_STATUS, draft.workStatus)], ...job, ["Monthly income", draft.monthlyIncome]] },
    { step: "credit", rows: [["Down payment", draft.downPayment], ["Social Security number", lastFour(draft.ssn)]] },
  ];
}

export function ReviewStep({ isSending, authorization, titles, onEdit, ...props }: StepProps & {
  /** Nothing can be changed then, because it would not be in what is sent. */
  isSending: boolean;
  /** The exact wording that is agreed to. It names the Privacy Policy. */
  authorization: string;
  titles: Record<CreditStep, string>;
  onEdit: (step: CreditStep) => void;
}) {
  const { draft, errors, change } = props;
  const [beforePolicy, afterPolicy] = authorization.split("Privacy Policy");
  return (
    <div className="space-y-6">
      <div className="border-b border-line">
        {sectionsOf(draft).map(({ step, rows }) => (
          <section key={step} aria-labelledby={`review-${step}`} className="border-t border-line py-4">
            <div className="flex items-center justify-between gap-4">
              <h3 id={`review-${step}`} className="font-semibold">
                {titles[step]}
              </h3>
              <button
                type="button"
                onClick={() => onEdit(step)}
                className="-my-2 -mr-3 inline-flex min-h-11 cursor-pointer items-center rounded-lg px-3 font-medium underline underline-offset-4 hover:bg-well hover:no-underline"
              >
                Edit<span className="sr-only"> {titles[step]}</span>
              </button>
            </div>
            <dl className="mt-2 space-y-1.5">
              {rows.map(([label, value]) => (
                <div key={label} className="grid grid-cols-[7.5rem_1fr] gap-4 sm:grid-cols-[2fr_3fr]">
                  <dt className="text-ink-2">{label}</dt>
                  <dd className={`wrap-anywhere tabular-nums ${value ? "" : "text-ink-2"}`}>{value || "Not given"}</dd>
                </div>
              ))}
            </dl>
          </section>
        ))}
      </div>

      <fieldset disabled={isSending} className="min-w-0 space-y-6 transition-opacity disabled:opacity-70">
        <div className="space-y-4">
          <CheckField id="hasTrade" checked={draft.hasTrade} onChange={(hasTrade) => change({ hasTrade })}>
            I have a car to trade in
          </CheckField>
          {draft.hasTrade && (
            <div className={`${FIELD_GRID} step-in`}>
              <TextField {...props} name="trade.year" label="Year" inputMode="numeric" />
              <TextField {...props} name="trade.make" label="Make" />
              <TextField {...props} name="trade.model" label="Model" />
              <TextField {...props} name="trade.mileage" label="Mileage" inputMode="numeric" />
            </div>
          )}
        </div>

        <div className="rounded-lg bg-well p-4">
          <CheckField id="authorization" checked={draft.agreed} onChange={(agreed) => change({ agreed })} error={errors.authorization}>
            {beforePolicy}
            <Link
              href="/privacy"
              target="_blank"
              aria-describedby="policy-note"
              className="font-medium underline underline-offset-4 hover:no-underline"
            >
              Privacy Policy
            </Link>
            {afterPolicy}
          </CheckField>
          <span id="policy-note" hidden>
            Opens in a new tab
          </span>
        </div>
      </fieldset>
    </div>
  );
}
