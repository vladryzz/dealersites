import { PLACEHOLDER, type DealerConfig } from "./schema";

// Values marked TODO_FROM_OWNER, and the items flagged "owner review", are
// not confirmed. Production builds reject TODO_FROM_OWNER (see schema.ts).
export const aamotorpdx: DealerConfig = {
  slug: "aamotorpdx",
  name: "A&A MOTOR PDX",
  // OWNER REVIEW: the owner has not confirmed this domain. With "www." because the old website sends everybody there
  // for good, and browsers remember that. Without "www." works too.
  domains: ["www.aamotorpdx.com"],
  dealercenter: {
    companyId: PLACEHOLDER,
    leadEmail: PLACEHOLDER,
    feedPath: PLACEHOLDER,
    // UNCONFIRMED: these column names are assumed (they match tests/fixtures/dealercenter-sample.csv,
    // which is invented data). Replace with the real names when DealerCenter's export arrives.
    fieldMap: {
      vin: "VIN",
      stockNumber: "StockNumber",
      year: "Year",
      make: "Make",
      model: "Model",
      trim: "Trim",
      price: "Price",
      mileage: "Mileage",
      bodyStyle: "BodyStyle",
      drivetrain: "Drivetrain",
      transmission: "Transmission",
      fuel: "FuelType",
      exteriorColor: "ExteriorColor",
      description: "Description",
      photos: "PhotoURLs",
    },
  },
  notifyEmails: [PLACEHOLDER],
  phone: "(503) 386-2867",
  address: { street: "5713 SE 82nd Ave", city: "Portland", state: "OR", zip: "97266" },
  timeZone: "America/Los_Angeles",
  hours: [
    { day: "Monday", open: "10:00", close: "18:00" },
    { day: "Tuesday", open: "10:00", close: "18:00" },
    { day: "Wednesday", open: "10:00", close: "18:00" },
    { day: "Thursday", open: "10:00", close: "18:00" },
    { day: "Friday", open: "10:00", close: "18:00" },
    { day: "Saturday", open: "10:00", close: "15:00" },
    { day: "Sunday" },
  ],
  // OWNER REVIEW: placeholder logo. No accent, so buttons are black. No `heroVideo` yet, so the newest car's photo is there.
  brand: { logoUrl: "/dealers/aamotorpdx/logo.svg" },
  tagline: "Driven by Trust, Powered by Value.",
  // OWNER REVIEW: neutral text built only from the known address, hours and phone.
  about:
    "A&A MOTOR PDX is a car dealership at 5713 SE 82nd Ave in Portland, Oregon. " +
    "Visit us Monday through Friday from 10 AM to 6 PM or Saturday from 10 AM to 3 PM, " +
    "or call (503) 386-2867.",
  // OWNER REVIEW: neutral answers built only from the known address, hours and phone.
  faq: [
    { q: "Where are you located?", a: "5713 SE 82nd Ave, Portland, OR 97266." },
    {
      q: "What are your hours?",
      a: "Monday through Friday 10 AM to 6 PM, Saturday 10 AM to 3 PM. We are closed on Sunday.",
    },
    { q: "How can I reach you?", a: "Call us at (503) 386-2867." },
  ],
  redirects: {},
  // Set only after a lawyer and A&A have approved the texts: docs/onboarding/lawyer-questions.md.
  legalApprovedOn: PLACEHOLDER,
  // OWNER REVIEW. No price, financing terms or availability promise belongs here.
  // {vehicle} is a whole phrase: "the 2020 Honda Civic EX", "your 2015 Ford", "your message"
  // or "your credit application". A line about a sold car is added after the paragraph that has it.
  replyTemplate: {
    subject: "About {vehicle}",
    body:
      "Hi there,\n\n" +
      "This is {dealerName}, writing back about {vehicle}. We received what you sent, " +
      "and someone from our team will read it and follow up with you personally.\n\n" +
      "If you would rather talk to someone, please call us at {phone} or stop by. " +
      "Our hours are {hours}.\n\n" +
      "Thank you,\n{dealerName}\n{phone}\n{address}",
  },
  smsEnabled: false,
};
