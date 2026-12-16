import { z } from "zod";

/**
 * Most leads one email address may send one dealer within an hour. Every lead triggers an automatic
 * reply, so without a limit a form could be used to flood a stranger's inbox.
 */
export const MAX_LEADS_PER_HOUR = 5;

/** What the forms send. All of it is untrusted until `LeadSchema` has parsed it. */
export type LeadInput = {
  type: "VEHICLE" | "TRADE" | "CONTACT";
  /** A UUID made for one page view. Sending the same form again unchanged creates no second lead. */
  idempotencyKey: string;
  firstName: string;
  lastName: string;
  email: string;
  phone?: string;
  message?: string;
  smsConsent: boolean;
  vehicleId?: string;
  trade?: { year: string | number; make: string; model: string; mileage: string | number; vin?: string };
  /** Honeypot: people never see this field, so a filled one means a bot. */
  website?: string;
};

/** No line breaks or other control characters, which could forge extra headers in an email. */
const ONE_LINE = /^[^\p{Cc}\p{Zl}\p{Zp}]*$/u;
const tooLong = (max: number) => `Use ${max} characters or fewer`;

export const line = (missing: string, max: number) =>
  z.string({ error: missing }).regex(ONE_LINE, "Remove the line break").trim().min(1, missing).max(max, tooLong(max));

/** Treats a blank field as one that was left out. */
export const optional = <T extends z.ZodType>(schema: T) =>
  z.preprocess((value) => (typeof value === "string" && value.trim() === "" ? undefined : value), schema.optional());

const digits = (phone: string) => phone.replace(/\D/g, "").length;
const PHONE_HELP = "Enter a phone number with area code, or leave it blank";

const wholeNumber = (help: string, inRange: (n: number) => boolean) =>
  z
    .union([z.string(), z.number()], { error: help })
    .transform((value) => String(value).trim().replace(/,/g, ""))
    .pipe(z.string().regex(/^\d{1,9}$/, help).transform(Number).refine(inRange, help));

export const contact = {
  idempotencyKey: z.uuid().toLowerCase(),
  firstName: line("Enter your first name", 60),
  lastName: line("Enter your last name", 60),
  email: line("Enter your email", 254)
    .regex(z.regexes.email, "Enter an email address like name@example.com")
    // Stored in lowercase, so one address always compares equal to itself.
    .toLowerCase(),
  phone: optional(
    line(PHONE_HELP, 30)
      .regex(/^[\d\s().+-]+$/, PHONE_HELP)
      .refine((phone) => digits(phone) >= 10 && digits(phone) <= 15, PHONE_HELP),
  ),
  message: optional(
    z
      .string()
      .regex(/^[^\0]*$/, "Remove the special characters") // Postgres cannot store a NUL
      .transform((text) => text.replace(/\r\n?/g, "\n").trim())
      .pipe(z.string().max(2000, tooLong(2000))),
  ),
  smsConsent: z.boolean(),
};

export const trade = z.object({
  year: wholeNumber("Enter the year, like 2015", (n) => n >= 1900 && n <= new Date().getFullYear() + 1),
  make: line("Enter the make, like Toyota", 40),
  model: line("Enter the model, like Camry", 60),
  mileage: wholeNumber("Enter the mileage as a number", (n) => n <= 1_000_000),
  vin: optional(
    line("", 100)
      .toUpperCase()
      .regex(/^[A-HJ-NPR-Z\d]{17}$/, "A VIN has 17 letters and numbers. Check it, or leave it blank"),
  ),
});

const LeadSchema = z.discriminatedUnion("type", [
  // A bad vehicle id is dropped rather than refused: the question still deserves an answer.
  z.object({ type: z.literal("VEHICLE"), ...contact, vehicleId: z.string().regex(/^\w{1,64}$/).optional().catch(undefined) }),
  z.object({ type: z.literal("TRADE"), ...contact, trade }),
  z.object({ type: z.literal("CONTACT"), ...contact }),
]);

/** The first problem of each field, keyed by its name ("email", "trade.year"). */
export function fieldErrors(error: z.ZodError): Record<string, string> {
  const errors: Record<string, string> = {};
  for (const { path, message } of error.issues) errors[path.join(".") || "form"] ??= message;
  return errors;
}

type Lead = z.infer<typeof LeadSchema>;

/** The lead with its values cleaned up, or every problem a visitor has to fix. */
export function parseLead(input: LeadInput): { lead: Lead } | { errors: Record<string, string> } {
  const parsed = LeadSchema.safeParse(input);
  const errors = parsed.success ? {} : fieldErrors(parsed.error);
  // Checked here because a schema's cross-field rule doesn't run while another field is wrong.
  if (input?.smsConsent === true && !String(input.phone ?? "").trim()) {
    errors.phone = "Enter a phone number to get texts, or untick the box below";
  }
  return parsed.success && !errors.phone ? { lead: parsed.data } : { errors };
}
