import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { getDealer } from "@/dealers";
import { buildAlert } from "@/leads/alert";
import { car, focus, lead } from "./helpers/reply";

const dealer = getDealer("aamotorpdx");
const done = { replyStatus: "SENT", adfStatus: "SENT", replySubject: "About your car", replyText: "Hi Testy,\n\nThanks." } as const;
const alert = (type: Parameters<typeof lead>[0], extra: Parameters<typeof lead>[1] = {}, vehicle = null as ReturnType<typeof car> | null) =>
  buildAlert({ lead: lead(type, { ...done, ...extra }), vehicle, dealer, willRetry: true });

beforeEach(() => vi.stubEnv("PLATFORM_SENDING_DOMAIN", "platform.example.com"));
afterEach(() => vi.unstubAllEnvs());

describe("buildAlert", () => {
  test("has the contact details, message, car, texting answer and the reply that was sent", () => {
    const { subject, text } = alert("VEHICLE", { message: "Can I see it?\nOn Saturday", smsConsent: true }, car());
    expect(subject).toBe("New lead (Car question): Testy McSample — 2020 Honda Civic EX");
    for (const part of [
      "Name: Testy McSample",
      "Email: testy@example.com",
      "Phone: (971) 555-0123",
      "Agreed to texts: yes",
      "2020 Honda Civic EX",
      "VIN: TESTVIN0000000001",
      "Stock number: STOCK-77",
      "> Can I see it?\n> On Saturday",
      "> Subject: About your car\n>\n> Hi Testy,\n>\n> Thanks.",
      "A new lead from the A&A MOTOR PDX website, sent on Dec 31, 4:00 PM PST.",
      "CAR THEY ASKED ABOUT",
      "Press Reply to write to the shopper at testy@example.com.",
    ]) {
      expect(text).toContain(part);
    }
    expect(text).not.toMatch(/NOT ANSWERED|NOT IN DEALERCENTER|sold/i);
  });

  test("a credit application names its car", () => {
    const { subject, text } = alert("FINANCE", {}, car());
    expect(subject).toBe("New lead (Financing): Testy McSample — 2020 Honda Civic EX");
    expect(text).toContain("CAR THEY WANT TO FINANCE\n2020 Honda Civic EX\nVIN: TESTVIN0000000001");
  });

  test("a sold car is marked as sold", () => {
    expect(alert("VEHICLE", {}, car({ status: "SOLD" })).text).toContain("This car is marked as sold.");
  });

  test("a trade has the car's details, including the VIN", () => {
    const { subject, text } = alert("TRADE", { tradeInfo: focus });
    expect(subject).toBe("New lead (Trade-in): Testy McSample — 2015 Ford Focus");
    expect(text).toContain("2015 Ford Focus");
    expect(text).toContain("Mileage: 98,400 miles");
    expect(text).toContain("VIN: 1FADP3F20FL000000");
  });

  test("a lead without a car names none, and it says so when the phone is missing", () => {
    const { subject, text } = alert("CONTACT", { phone: null });
    expect(subject).toBe("New lead (Message): Testy McSample");
    expect(text).toContain("Phone: not given");
    expect(text).toContain("Agreed to texts: no");
  });

  test("says plainly what has not been done yet", () => {
    const { text } = alert("CONTACT", { replyStatus: "PENDING", adfStatus: "PENDING" });
    expect(text).toContain("NOT ANSWERED: The shopper has NOT been answered yet.");
    expect(text).toContain("NOT IN DEALERCENTER: DealerCenter has NOT received this lead.");
    expect(text).toContain("We will keep trying");
    expect(text).not.toContain("Thanks.");
    const last = buildAlert({ lead: lead("CONTACT"), vehicle: null, dealer, willRetry: false });
    expect(last.text).not.toContain("We will keep trying");
  });

  test("a finance alert links to the portal and holds nothing from the application", () => {
    const { subject, text } = alert("FINANCE", { message: "SSN 123-45-6789, DOB 01/02/1980, income 5200" });
    expect(subject).toBe("New lead (Financing): Testy McSample");
    expect(text).toContain("Credit application received");
    expect(text).toContain("https://app.platform.example.com/portal/leads/lead-1");
    expect(text).not.toMatch(/6789|1980|5200|SSN|DOB/);
  });

  test("without a platform domain a finance alert still has no broken link", () => {
    vi.stubEnv("PLATFORM_SENDING_DOMAIN", "");
    expect(alert("FINANCE").text).not.toContain("https://app.");
  });

  test("line breaks in a name cannot add lines", () => {
    const { subject, text } = alert("CONTACT", { firstName: "Testy\r\nBcc: x@example.com", lastName: "Mc\u2028Sample" });
    expect(subject).toBe("New lead (Message): Testy Bcc: x@example.com Mc Sample");
    expect(text).not.toMatch(/^Bcc:/m);
  });

  test.each(["\n", "\r\n", "\r", "\v", "\f", "\u0085", "\u2028", "\u2029"])("every kind of line break in a message is quoted: %j", (lineBreak) => {
    expect(alert("CONTACT", { message: `Hi${lineBreak}NOT ANSWERED` }).text).toContain("MESSAGE\n> Hi\n> NOT ANSWERED");
  });

  test("characters that change the direction of text are dropped from single lines", () => {
    const { subject, text } = alert("CONTACT", { firstName: "Te\u202esty\u2066", lastName: "\u200fMc\u061cSample\u2069" });
    expect(subject).toBe("New lead (Message): Testy McSample");
    expect(text).toContain("Name: Testy McSample\n");
  });

  test("after an unclear failure it does not claim that the shopper got nothing", () => {
    const { text } = alert("CONTACT", { replyStatus: "PENDING", replyUnclear: true });
    expect(text).toContain("We could not confirm that the shopper got our reply.");
    expect(text).not.toContain("NOT been answered");
  });

  test("after an unclear ADF failure it asks to look in DealerCenter first", () => {
    const { text } = alert("CONTACT", { adfStatus: "PENDING", adfText: "<adf/>" });
    expect(text).toContain("We could not confirm that DealerCenter got this lead.");
    expect(text).toContain("Please look in DealerCenter before you add it yourself.");
    expect(text).not.toContain("has NOT received");
  });
});
