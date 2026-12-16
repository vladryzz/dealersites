import { randomUUID } from "node:crypto";
import { authorizationText, type CreditAppInput } from "@/credit/schema";

/** 32 bytes of nothing secret. */
export const TEST_KEY = Buffer.alloc(32, "test-only").toString("base64");

/** A specimen the Social Security Administration published in a pamphlet. It belongs to nobody. */
export const SPECIMEN_SSN = "219-09-9999";

/** An invented applicant. Every detail is unusual enough to be found wherever it leaks. */
export function application(extra: Partial<Record<keyof CreditAppInput, unknown>> = {}): CreditAppInput {
  return {
    idempotencyKey: randomUUID(),
    firstName: "Testy",
    lastName: "McSample",
    email: "testy@example.com",
    phone: "503-555-0100",
    dob: "07/23/1984",
    street: "742 Zephyrquarry Ln",
    city: "Imaginaryville",
    state: "OR",
    zip: "97299",
    housing: "RENT",
    timeAtAddress: "2TO5",
    noLicense: false,
    licenseState: "WA",
    licenseNumber: "ZQ4471902",
    licenseExpires: "11/30/2031",
    workStatus: "EMPLOYED",
    timeAtJob: "GT5",
    employer: "Fakecorp Widgets",
    monthlyIncome: "$43,217",
    downPayment: "12,389",
    ssn: SPECIMEN_SSN,
    trade: { year: "2015", make: "Subaru", model: "Outbackish", mileage: "98,765" },
    authorization: authorizationText("A&A MOTOR PDX"),
    ...extra,
  } as CreditAppInput;
}

const b64 = (text: string) => Buffer.from(text).toString("base64").replace(/=+$/, "");

/** Everything in `application()` that may only exist encrypted, in each form it could leak in. */
export const SENSITIVE = [
  "219-09-9999", "219099999", "219 09 9999", b64("219-09-9999"), b64("219099999"),
  "07/23/1984", "1984-07-23", "07231984", "7/23/1984", "19840723", b64("1984-07-23"),
  "ZQ4471902", "11/30/2031", "2031-11-30",
  "Zephyrquarry", "Imaginaryville", "97299",
  "Fakecorp", "43217", "43,217", "12389", "12,389",
  "Subaru", "Outbackish", "98765", "98,765",
  "EMPLOYED", "2TO5", "I authorize",
];

/** The sensitive values found in `text`. Their names would do, but these are invented. */
export const leaks = (text: string) => SENSITIVE.filter((value) => text.toLowerCase().includes(value.toLowerCase()));

/** Starts like a real file of its type, and holds a mark to search for. */
export const SCAN_MARK = "SCANMARK-ZQ4471902";
const file = (start: number[] | string, name = "id.bin", type = "application/octet-stream") =>
  new File([typeof start === "string" ? start : new Uint8Array(start), SCAN_MARK], name, { type });
const ftyp = (brand: string, compatible = "") => `\0\0\0\x18ftyp${brand}\0\0\0\0${compatible}`;
export const scans = {
  jpeg: () => file([0xff, 0xd8, 0xff, 0xe0]),
  png: () => file([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
  heic: () => file(ftyp("heic", "mif1")),
  pdf: () => file("%PDF-1.7\n"),
  /** Claims to be a photo, by name and by type. */
  disguised: () => file("<script>alert(1)</script>", "id.jpg", "image/jpeg"),
  avif: () => file(ftyp("avif", "mif1"), "id.heic", "image/heic"),
};
