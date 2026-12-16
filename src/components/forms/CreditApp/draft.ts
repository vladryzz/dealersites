import { type CreditAppInput, type CreditStep, readDate, readDollars, readSsn } from "@/credit/schema";

/** An ID photo or PDF that the visitor chose. Already redrawn and checked once it is ready. */
export type ScanDraft = "preparing" | File | null;

const TEXTS = {
  firstName: "", lastName: "", phone: "", email: "", dob: "",
  street: "", city: "", state: "", zip: "", housing: "", timeAtAddress: "",
  licenseState: "", licenseNumber: "", licenseExpires: "",
  workStatus: "", timeAtJob: "", employer: "", monthlyIncome: "",
  downPayment: "", ssn: "",
  "trade.year": "", "trade.make": "", "trade.model": "", "trade.mileage": "",
};

/** What was entered so far. Lives in the page's memory and nowhere else. */
export const EMPTY_DRAFT = { ...TEXTS, noLicense: false, hasTrade: false, agreed: false, scan: null as ScanDraft };
export type Draft = typeof EMPTY_DRAFT;
export type TextName = keyof typeof TEXTS;

/** What every step gets to show and change the draft. */
export type StepProps = {
  draft: Draft;
  errors: Record<string, string>;
  /** For what the visitor enters. The fields lose their errors. */
  change: (values: Partial<Draft>) => void;
  /** Writes a text in its usual form once the visitor leaves its field. Errors stay. */
  tidyUp: (name: TextName) => void;
};

export const isUntouched = (draft: Draft) =>
  (Object.keys(EMPTY_DRAFT) as (keyof Draft)[]).every((name) => draft[name] === EMPTY_DRAFT[name]);

export const hasJob = (draft: Draft) => draft.workStatus === "EMPLOYED" || draft.workStatus === "SELF_EMPLOYED";

function tidyDate(text: string): string {
  const iso = readDate(text);
  return iso ? `${iso.slice(5, 7)}/${iso.slice(8)}/${iso.slice(0, 4)}` : text;
}
function tidyDollars(text: string): string {
  const amount = readDollars(text);
  return amount === null ? text : `$${amount.toLocaleString("en-US", { minimumFractionDigits: amount % 1 ? 2 : 0 })}`;
}
const TIDY: Partial<Record<TextName, (text: string) => string>> = {
  dob: tidyDate,
  licenseExpires: tidyDate,
  monthlyIncome: tidyDollars,
  downPayment: tidyDollars,
  ssn: (text) => readSsn(text) ?? text,
};
/** A text in its usual form, such as "$4,000" for "4000". What can't be read stays as it was typed. */
export const tidy = (name: TextName, text: string) => TIDY[name]?.(text) ?? text;

export function tidyAll(draft: Draft): Draft {
  const texts = (Object.keys(TIDY) as TextName[]).map((name) => [name, tidy(name, draft[name])]);
  return { ...draft, ...Object.fromEntries(texts) };
}

export function toInput(draft: Draft, idempotencyKey: string, authorization: string): CreditAppInput {
  const { hasTrade, agreed, scan, "trade.year": year, "trade.make": make, "trade.model": model, "trade.mileage": mileage, ...fields } = draft;
  return {
    ...fields,
    idempotencyKey,
    idScan: scan instanceof File ? scan : undefined,
    trade: hasTrade ? { year, make, model, mileage } : undefined,
    authorization: agreed ? authorization : undefined,
  };
}

const STEP_FIELDS: Record<CreditStep, string[]> = {
  you: ["firstName", "lastName", "phone", "email", "dob"],
  home: ["street", "city", "state", "zip", "housing", "timeAtAddress"],
  id: ["idScan", "noLicense", "licenseState", "licenseNumber", "licenseExpires"],
  work: ["workStatus", "timeAtJob", "employer", "monthlyIncome"],
  credit: ["downPayment", "ssn"],
  review: ["trade", "trade.year", "trade.make", "trade.model", "trade.mileage", "authorization"],
};

/** The step that shows a field's error, or undefined for a problem with the whole application. */
export const stepOfField = (name: string) =>
  (Object.keys(STEP_FIELDS) as CreditStep[]).find((step) => STEP_FIELDS[step].includes(name));
