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
    // UNCONFIRMED, like the names above.
    photoSeparator: "|",
  },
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
  // OWNER REVIEW: neutral text built only from the known address, hours and phone. What is in {braces} comes from above.
  about:
    "{dealerName} is a used car dealership at {address}, for drivers from Portland and Vancouver, WA. " +
    "Our hours are {hours}. Stop by, or call us at {phone}.",
  // OWNER REVIEW: neutral answers, likewise. The first four are on the home page too. "Best" only in a question, never
  // as a claim about the dealer.
  faq: [
    {
      q: "Where can I buy a used car near Portland and Vancouver, WA?",
      a: "{dealerName} is at {address}, across the Columbia River from Vancouver. Our hours are {hours}.",
    },
    {
      q: "How do I choose the best used car dealership in Portland?",
      a:
        "Compare the full price with all fees, not only the price in the ad. Read recent reviews, the bad ones too. " +
        "Look up the car's history by its VIN, and ask a mechanic you trust to look at it before you buy.",
    },
    {
      q: "Can I see the cars online before I visit?",
      a:
        "Yes. Our home page has the cars that are for sale now. Each has its own page with the details, " +
        "and a form to ask whether it is still available.",
    },
    {
      q: "Can I apply for financing online?",
      a: "Yes. The application on our financing page has six short steps. Or call us at {phone}.",
    },
    {
      q: "Can I sell you my car or trade it in?",
      a: "Tell us about it on the page “Sell your car”, and we'll get back to you.",
    },
    { q: "Where are you located?", a: "{address}." },
    { q: "What are your hours?", a: "{hours}." },
    { q: "How can I reach you?", a: "Call us at {phone}." },
  ],
  // OWNER REVIEW: that they want shoppers from Vancouver, and the way from there.
  nearby: [
    {
      slug: "vancouver-wa",
      city: "Vancouver",
      state: "WA",
      way: "Take I-205 south across the Columbia River into Portland, then head for SE 82nd Avenue. We are at {address}.",
    },
  ],
  // Still to come from the owner, and not on the website until then: `openedIn`, `carsSold` and `reviews`.
  // Only real ones: docs/onboarding/google.md.
  redirects: {},
  // Set only after a lawyer and A&A have approved the texts: docs/onboarding/lawyer-questions.md.
  legalApprovedOn: PLACEHOLDER,
  smsEnabled: false,
};
