import { getDealer } from "@/dealers";
import type { Lead, LeadType, Vehicle } from "@/generated/prisma/client";
import type { ReplyContext } from "@/leads/reply";

export const SIGN_OFF = "A&A MOTOR PDX\n(503) 386-2867\n5713 SE 82nd Ave, Portland, OR 97266";

export function car(extra: Partial<Vehicle> = {}): Vehicle {
  return {
    id: "car-1",
    dealerSlug: "aamotorpdx",
    vin: "TESTVIN0000000001",
    stockNumber: "STOCK-77",
    year: 2020,
    make: "Honda",
    model: "Civic",
    trim: "EX",
    price: 18995,
    mileage: 42100,
    bodyType: "CAR",
    drivetrain: "FWD",
    transmission: "CVT",
    fuel: "Gasoline",
    exteriorColor: "Silver",
    description: "Secret feed description",
    photos: ["https://photos.example.com/1.jpg"],
    status: "LISTED",
    firstSeenAt: new Date(0),
    lastSeenAt: new Date(0),
    soldAt: null,
    ...extra,
  };
}

export const elantra = car({ id: "car-2", vin: "TESTVIN0000000002", year: 2022, make: "Hyundai", model: "Elantra", trim: "SEL", price: 21000, mileage: 18900 });
export const altima = car({ id: "car-3", vin: "TESTVIN0000000003", year: 2015, make: "Nissan", model: "Altima", trim: "S", price: 7650, mileage: 121500 });

export function lead(type: LeadType, extra: Partial<Lead> = {}): Lead {
  return {
    id: "lead-1",
    dealerSlug: "aamotorpdx",
    type,
    idempotencyKey: "key-1",
    vehicleId: null,
    firstName: "Testy",
    lastName: "McSample",
    email: "testy@example.com",
    phone: "(971) 555-0123",
    message: null,
    smsConsent: false,
    tradeInfo: null,
    createdAt: new Date(0),
    replyStatus: "PENDING",
    replySource: null,
    replyReason: null,
    replySentAt: null,
    adfStatus: "PENDING",
    dealerAlertStatus: "PENDING",
    attempts: 0,
    heldReason: null,
    heldNoticeId: null,
    replyEmailId: null,
    adfEmailId: null,
    alertEmailId: null,
    replyProblem: null,
    adfProblem: null,
    alertProblem: null,
    replyFailedAt: null,
    adfFailedAt: null,
    alertFailedAt: null,
    adfSentAt: null,
    alertSentAt: null,
    visitorKey: null,
    lastError: null,
    nextAttemptAt: new Date(0),
    replySubject: null,
    replyText: null,
    replyUnclear: false,
    adfUnclear: false,
    alertUnclear: false,
    adfText: null,
    alertSubject: null,
    alertText: null,
    ...extra,
  };
}

export const focus = { year: 2015, make: "Ford", model: "Focus", mileage: 98400, vin: "1FADP3F20FL000000" };

export function context(type: LeadType, extra: Partial<ReplyContext> = {}): ReplyContext {
  return { dealer: getDealer("aamotorpdx"), lead: lead(type), vehicle: null, similar: [], ...extra };
}

export const listed = () => context("VEHICLE", { vehicle: car(), similar: [elantra, altima] });
export const unpriced = () => context("VEHICLE", { vehicle: car({ price: 0 }) });
export const sold = () =>
  context("VEHICLE", { vehicle: car({ status: "SOLD", soldAt: new Date(0) }), similar: [elantra, altima] });
export const trade = () => context("TRADE", { lead: lead("TRADE", { tradeInfo: focus }) });
export const contact = () => context("CONTACT", { lead: lead("CONTACT", { message: "Are you open Saturday?" }) });
export const finance = () => context("FINANCE");

/** A sold car with two similar ones: the same year, make, model and trim, and the same model. */
export const twin = car({ id: "car-4", vin: "TESTVIN0000000004", mileage: 30500 });
export const cousin = car({ id: "car-5", vin: "TESTVIN0000000005", year: 2019, trim: "LX", mileage: 51200 });
export const soldTwin = () => ({ ...sold(), similar: [twin, cousin] });
export const soldAlone = () => ({ ...sold(), similar: [] });

/** The situations that tests/fixtures/reply-checks.json refers to by name. */
export const CONTEXTS: Record<string, () => ReplyContext> = {
  listed,
  unpriced,
  sold,
  soldTwin,
  soldAlone,
  trade,
  contact,
  finance,
};

/** A complete reply around the given paragraphs. */
export const email = (paragraphs: string, signOff = `Thanks,\n${SIGN_OFF}`) => ({
  subject: "Your question for A&A MOTOR PDX",
  text: `Hi Testy,\n\n${paragraphs}\n\n${signOff}`,
});
