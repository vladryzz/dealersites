import { z } from "zod";
import { contact, fieldErrors, line, optional, trade } from "@/leads/schema";

// The credit application's fields and rules. The form checks each step with them before moving on, and
// the server checks everything again. Messages are fixed texts: none may repeat what was typed.

/** What the form sends. All of it is untrusted until `parseCreditApp` has read it. */
export type CreditAppInput = {
  /** A UUID made for one form. Sending the same application again unchanged creates no second lead. */
  idempotencyKey: string;
  /** As on every form: see LeadInput. */
  website?: string;
  formToken?: string;
  firstName: string;
  lastName: string;
  email: string;
  phone?: string;
  /** MM/DD/YYYY, as are the other dates. */
  dob: string;
  street: string;
  city: string;
  state: string;
  zip: string;
  housing: string;
  timeAtAddress: string;
  idScan?: File;
  noLicense: boolean;
  licenseState?: string;
  licenseNumber?: string;
  licenseExpires?: string;
  workStatus: string;
  timeAtJob?: string;
  employer?: string;
  /** In dollars, as typed: "$4,000". */
  monthlyIncome: string;
  downPayment: string;
  ssn: string;
  trade?: { year: string; make: string; model: string; mileage: string };
  /** The car whose page led here. It is stored with the lead, not with the encrypted details. */
  vehicleId?: string;
  /** The wording that was on the page when the visitor ticked its box. Missing if it isn't ticked. */
  authorization?: string;
};

export const HOUSING = { RENT: "Rent", MORTGAGE: "Mortgage", OWN: "Own outright", FAMILY: "Live with family" };
export const TIME = { LT1: "Under 1 year", "1TO2": "1 to 2 years", "2TO5": "2 to 5 years", GT5: "Over 5 years" };
export const WORK_STATUS = { EMPLOYED: "Employed", SELF_EMPLOYED: "Self-employed", RETIRED: "Retired", OTHER: "Other" };

export const STATES = (
  "AL AK AZ AR CA CO CT DE DC FL GA HI ID IL IN IA KS KY LA ME MD MA MI MN MS MO MT NE NV NH NJ NM NY NC ND OH OK OR PA " +
  "PR RI SC SD TN TX UT VT VA WA WV WI WY AS GU MP VI"
).split(" ");

/** The wording the visitor agrees to. Stored with the application exactly as it was shown. */
export const authorizationText = (dealerName: string) =>
  `I authorize ${dealerName} and its lenders to check my credit and verify my employment, and accept the Privacy Policy.`;

/** Today at the dealership, as YYYY-MM-DD. */
export function dealerToday(timeZone: string, now = new Date()): string {
  const parts = new Intl.DateTimeFormat("en-US", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" }).formatToParts(now);
  const part = (type: string) => parts.find((p) => p.type === type)!.value;
  return `${part("year")}-${part("month")}-${part("day")}`;
}

/** Reads "7/23/1984", "07231984" (a numeric keyboard has no slash) or "1984-07-23". Null if there is no such day. */
export function readDate(typed: string): string | null {
  const text = typed.trim();
  const iso = /^(\d{4})-(\d\d)-(\d\d)$/.exec(text);
  const us = /^(\d{1,2})([/. -])(\d{1,2})\2(\d{4})$/.exec(text);
  const digits = /^(\d\d)(\d\d)(\d{4})$/.exec(text);
  const [year, month, day] = iso ? iso.slice(1) : us ? [us[4], us[1], us[3]] : digits ? [digits[3], digits[1], digits[2]] : [];
  if (!year) return null;
  const result = `${year}-${month.padStart(2, "0")}-${day.padStart(2, "0")}`;
  const date = new Date(`${result}T00:00:00Z`);
  // JavaScript turns February 30 into March 2.
  return !Number.isNaN(date.getTime()) && date.toISOString().startsWith(result) ? result : null;
}

/** "219099999" -> "219-09-9999". Null if it isn't nine digits, or a number that is never issued. */
export function readSsn(typed: string): string | null {
  const [, area, group, serial] = /^(\d{3})[- ]?(\d\d)[- ]?(\d{4})$/.exec(typed.trim()) ?? [];
  if (!area || /^(?:000|666|9\d\d)$/.test(area) || group === "00" || serial === "0000") return null;
  return `${area}-${group}-${serial}`;
}

/** Reads typed text with `read`, whose null means that it can't be used. */
const readWith = <T>(help: string, read: (text: string) => T | null) =>
  z.string({ error: help }).transform((text, ctx): T => {
    const value = read(text);
    if (value !== null) return value;
    ctx.addIssue({ code: "custom", message: help });
    return z.NEVER;
  });

/** Reads "$4,000", "4000" or "4,000.50", up to a million. */
export function readDollars(typed: string): number | null {
  const amount = /^\$?\s*(\d{1,3}(?:,\d{3})+|\d+)(\.\d\d)?$/.exec(typed.trim());
  const value = amount && Number(amount[1].replaceAll(",", "") + (amount[2] ?? ""));
  return value !== null && value <= 1_000_000 ? value : null;
}

const choice = <T extends string>(options: Record<T, string>, help: string) =>
  z.enum(Object.keys(options) as T[], { error: help });
const oneOfStates = (help: string) => z.enum(STATES, { error: help });

/** `date` some years earlier. February 29 becomes a day that doesn't exist but still sorts correctly. */
const yearsBefore = (date: string, years: number) => `${Number(date.slice(0, 4)) - years}${date.slice(4)}`;

export type CreditAppRules = {
  /** The dealer's local date. */
  today: string;
  /** The only wording that counts as agreement. */
  authorization: string;
};

const birthDate = (today: string) =>
  readWith("Enter your date of birth as MM/DD/YYYY", readDate)
    .refine((date) => date > yearsBefore(today, 121) && date <= today, "Check the year of your date of birth")
    .refine((date) => date > today || date <= yearsBefore(today, 18), "You must be at least 18 to apply");

const license = {
  licenseState: optional(oneOfStates("Choose a state from the list")),
  licenseNumber: optional(line("", 30).regex(/^[A-Z\d* -]+$/i, "Use only letters, numbers and dashes")),
  licenseExpires: optional(readWith("Enter the date as MM/DD/YYYY, or leave it blank", readDate)),
};

const schemasFor = ({ today, authorization }: CreditAppRules) => ({
  you: z.object({
    firstName: contact.firstName,
    lastName: contact.lastName,
    email: contact.email,
    phone: contact.phone,
    dob: birthDate(today),
  }),
  home: z.object({
    street: line("Enter your street address", 120),
    city: line("Enter your city", 60),
    state: oneOfStates("Choose your state"),
    zip: line("Enter your ZIP code", 10).regex(/^\d{5}(?:-\d{4})?$/, "Enter a ZIP code like 97266"),
    housing: choice(HOUSING, "Choose one"),
    timeAtAddress: choice(TIME, "Choose one"),
  }),
  // The scan is a file, which scan.ts checks.
  id: z.discriminatedUnion("noLicense", [
    z.object({ noLicense: z.literal(true) }),
    z.object({ noLicense: z.literal(false), ...license }),
  ]),
  work: z
    .object({ monthlyIncome: readWith("Enter a dollar amount, like 4,000", readDollars) })
    .and(
      z.discriminatedUnion(
        "workStatus",
        [
          z.object({
            workStatus: z.enum(["EMPLOYED", "SELF_EMPLOYED"]),
            timeAtJob: choice(TIME, "Choose one"),
            employer: optional(line("", 100)),
          }),
          z.object({ workStatus: z.enum(["RETIRED", "OTHER"]) }),
        ],
        { error: "Choose one" },
      ),
    ),
  credit: z.object({
    downPayment: readWith("Enter a dollar amount, or 0 for none", readDollars),
    ssn: readWith("Enter your 9-digit Social Security number", readSsn),
  }),
  review: z.object({
    trade: trade.omit({ vin: true }).optional(),
    authorization: z.literal(authorization, {
      error: ({ input }) =>
        input === undefined
          ? "Tick this box to send your application"
          : "This page is out of date. Please reload it to see the current wording.",
    }),
  }),
});

type Schemas = ReturnType<typeof schemasFor>;
export type CreditStep = keyof Schemas;
export const CREDIT_STEPS: CreditStep[] = ["you", "home", "id", "work", "credit", "review"];

/** One step's problems by field name, and its values if there are none. */
export function parseStep(step: CreditStep, input: CreditAppInput, rules: CreditAppRules) {
  const parsed = schemasFor(rules)[step].safeParse(input);
  return parsed.success ? { data: parsed.data, errors: {} } : { errors: fieldErrors(parsed.error) };
}

type Parsed = { [Step in CreditStep]: z.infer<Schemas[Step]> };
type AnyKey<T> = T extends unknown ? keyof T : never;
type ValueOf<T, K> = T extends unknown ? (K extends keyof T ? T[K] : undefined) : never;
/** A union as one object, in which what only some members have is optional. */
type Flat<T> = { [K in keyof T]: T[K] } & { [K in Exclude<AnyKey<T>, keyof T>]?: ValueOf<T, K> };
type Everything = Parsed["home"] & Flat<Parsed["id"]> & Flat<Parsed["work"]> & Parsed["credit"] & Parsed["review"] & Pick<Parsed["you"], "dob">;

/** What the encrypted part of a credit application holds. Dates are YYYY-MM-DD, amounts are dollars. */
export type CreditAppDetails = Omit<Everything, "authorization"> & {
  authorization: { text: string; agreedAt: string };
};

type ParsedApp = { idempotencyKey: string; contact: Omit<Parsed["you"], "dob">; details: Everything };

/** The application with its values cleaned up, or every problem in it. */
export function parseCreditApp(input: CreditAppInput, rules: CreditAppRules): ParsedApp | { errors: Record<string, string> } {
  const key = z.object({ idempotencyKey: contact.idempotencyKey }).safeParse(input);
  const steps = CREDIT_STEPS.map((step) => parseStep(step, input, rules));
  const errors: Record<string, string> = Object.assign(key.success ? {} : fieldErrors(key.error), ...steps.map((step) => step.errors));
  if (!key.success || Object.keys(errors).length > 0) return { errors };
  const all: Parsed["you"] & Everything = Object.assign({}, ...steps.map((step) => step.data));
  const { firstName, lastName, email, phone, ...details } = all;
  return { idempotencyKey: key.data.idempotencyKey, contact: { firstName, lastName, email, phone }, details };
}
