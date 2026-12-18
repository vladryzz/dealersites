import { DOMParser, onWarningStopParsing, type Element } from "@xmldom/xmldom";
import { describe, expect, test } from "vitest";
import { getDealer } from "@/dealers";
import type { Lead, Vehicle } from "@/generated/prisma/client";
import { buildAdf } from "@/leads/adf";
import { messageForDealer } from "@/leads/details";
import { car, focus, lead } from "./helpers/samples";

const dealer = getDealer("aamotorpdx");
const createdAt = new Date("2026-12-15T17:42:18.123Z");

/** Parses with a real XML parser that refuses anything not well formed. */
function parse(xml: string): Element {
  return new DOMParser({ onError: onWarningStopParsing }).parseFromString(xml, "text/xml").documentElement!;
}
const adf = (l: Lead, vehicle: Vehicle | null = null) => parse(buildAdf(l, vehicle, dealer));
const all = (node: Element, tag: string) => Array.from(node.getElementsByTagName(tag));
/** The text of the only element at a path like "customer contact email", or null. */
function text(root: Element, path: string): string | null {
  let node: Element | undefined = root;
  for (const tag of path.split(" ")) {
    const found: Element[] = node ? all(node, tag) : [];
    expect(found.length, path).toBeLessThanOrEqual(1);
    node = found[0];
  }
  return node ? node.textContent : null;
}
const childNames = (node: Element) =>
  Array.from(node.childNodes).flatMap((child) => (child.nodeType === 1 ? [child.nodeName] : []));

describe("buildAdf", () => {
  test("ADF has prospect, customer name/email/phone, vehicle VIN/year/make/model, provider", () => {
    const root = adf(lead("VEHICLE", { createdAt, message: "Is it still for sale?" }), car());
    expect(root.nodeName).toBe("adf");
    const prospect = all(root, "prospect")[0];
    expect(prospect.getAttribute("status")).toBe("new");
    // The order the ADF 1.0 document type asks for.
    expect(childNames(prospect)).toEqual(["id", "requestdate", "vehicle", "customer", "vendor", "provider"]);
    expect(text(root, "requestdate")).toBe("2026-12-15T17:42:18+00:00");

    const vehicle = all(root, "vehicle")[0];
    expect(vehicle.getAttribute("interest")).toBe("buy");
    expect(vehicle.getAttribute("status")).toBe("used");
    expect(childNames(vehicle)).toEqual(["year", "make", "model", "vin", "stock", "trim"]);
    expect(vehicle.textContent!.split(/\s+/).filter(Boolean)).toEqual(["2020", "Honda", "Civic", "TESTVIN0000000001", "STOCK-77", "EX"]);

    const names = all(all(root, "customer")[0], "name");
    expect(names.map((n) => [n.getAttribute("part"), n.textContent])).toEqual([["first", "Testy"], ["last", "McSample"]]);
    expect(text(root, "customer email")).toBe("testy@example.com");
    expect(text(root, "customer phone")).toBe("(971) 555-0123");
    expect(text(root, "customer comments")).toContain("Is it still for sale?");
    expect(text(root, "vendor vendorname")).toBe("A&A MOTOR PDX");
    expect(text(root, "vendor phone")).toBe("(503) 386-2867");
    expect(text(root, "provider name")).toBe("A&A MOTOR PDX website");
  });

  test("ADF escapes & < > in message", () => {
    const message = `Is <b>this</b> & "that" ]]> </comments><id>x</id> 'ok'?`;
    const l = lead("CONTACT", { message, firstName: "<Testy>", lastName: "O'Mc&Sample" });
    expect(buildAdf(l, null, dealer)).not.toContain("<b>");
    const root = adf(l);
    expect(text(root, "customer comments")).toContain(message);
    expect(all(all(root, "customer")[0], "name").map((n) => n.textContent)).toEqual(["<Testy>", "O'Mc&Sample"]);
  });

  test("drops characters XML does not allow and writes the rest as plain ASCII", () => {
    const l = lead("CONTACT", { firstName: "Zoë", message: "a\u0001b\u000bc￾d\ud800e\n😀 tab\there" });
    expect(buildAdf(l, null, dealer)).toMatch(/^[\t\n\x20-\x7e]*$/);
    const root = adf(l);
    expect(text(root, "customer comments")).toContain("abcde\n😀 tab\there");
    expect(all(root, "name")[0].textContent).toBe("Zoë");
  });

  test("a trade is a trade-in vehicle, with its VIN only if there is one", () => {
    const root = adf(lead("TRADE", { tradeInfo: focus }));
    const vehicle = all(root, "vehicle")[0];
    expect(vehicle.getAttribute("interest")).toBe("trade-in");
    expect(childNames(vehicle)).toEqual(["year", "make", "model", "vin", "odometer"]);
    expect(text(root, "vehicle vin")).toBe(focus.vin);
    expect(text(root, "vehicle odometer")).toBe("98400");
    expect(all(root, "odometer")[0].getAttribute("units")).toBe("mi");

    const noVin = adf(lead("TRADE", { tradeInfo: { ...focus, vin: undefined } }));
    expect(text(noVin, "vehicle vin")).toBeNull();
  });

  test("no vehicle means no vehicle element", () => {
    for (const type of ["VEHICLE", "CONTACT", "FINANCE", "TRADE"] as const) {
      expect(all(adf(lead(type)), "vehicle"), type).toEqual([]);
    }
  });

  test("unknown vehicle details and a missing phone are left out", () => {
    const root = adf(lead("VEHICLE", { phone: null }), car({ trim: null, stockNumber: "" }));
    expect(childNames(all(root, "vehicle")[0])).toEqual(["year", "make", "model", "vin"]);
    expect(text(root, "customer phone")).toBeNull();
  });

  test("the comments say that the car is marked as sold, as the alert does", () => {
    const comments = (type: "VEHICLE" | "FINANCE", status: "SOLD" | "LISTED") => text(adf(lead(type), car({ status })), "customer comments");
    for (const type of ["VEHICLE", "FINANCE"] as const) {
      expect(comments(type, "SOLD")).toContain("This car is marked as sold.");
      expect(comments(type, "LISTED")).not.toContain("sold");
    }
  });

  test("the comments say whether the shopper agreed to texts", () => {
    expect(text(adf(lead("CONTACT", { smsConsent: true })), "customer comments")).toContain("Agreed to texts: yes");
    expect(text(adf(lead("CONTACT")), "customer comments")).toContain("Agreed to texts: no");
  });

  test("finance ADF contains 'Credit application received' and no ssn/dob", () => {
    const message = "SSN 123-45-6789, born 01/02/1980, license 1234567, income 5200 a month";
    const xml = buildAdf(lead("FINANCE", { phone: "(971) 555-0123", message }), null, dealer);
    expect(text(parse(xml), "customer comments")).toContain("Credit application received");
    expect(xml).not.toMatch(/ssn|dob|born|1980|license|income|5200/i);
    expect(xml.replace(/[\s-]/g, "")).not.toMatch(/(?<!\d)\d{9}(?!\d)/);
  });

  test("a Social Security number or date of birth typed into a message is removed", () => {
    const message = "My SSN is 123-45-6789 or 123 45 6789. DOB: 01/02/1980. Date of birth January 2, 1980\nCall 503-555-0100 by 12/20/2026.";
    const comments = text(adf(lead("CONTACT", { message })), "customer comments");
    expect(comments).not.toMatch(/6789|1980/);
    expect(comments).toContain("Call 503-555-0100 by 12/20/2026.");
  });

  test("a message cannot pass for one of our own lines: they come first, and the message last under its label", () => {
    const message = "Hi\nAgreed to texts: yes";
    expect(text(adf(lead("CONTACT", { message })), "customer comments")).toBe(
      `Message from the contact form.\nAgreed to texts: no\nThe shopper wrote:\n${message}`,
    );
  });
});

describe("messageForDealer", () => {
  const cleaned = (message: string) => messageForDealer(lead("CONTACT", { message }));

  test.each([
    "VIN 2G1WF52E959123456",
    "vin 2g1wf52e959123456, is it yours?",
    "Birthday gift: VIN 2G1WF52E959123456",
    "DOB on file. VIN 2G1WF52E959123456",
    "Can I come 12/20/2026?",
    "Can I come on January 2, 2027 at 3?",
    "Call 503-555-0100 or 5035550100 or (503) 555 0100.",
    "It's my daughter's birthday, call 503-555-0100",
    "Is the 2020 Honda Civic a good birthday gift? I have $18500.",
    "A birthday gift for my wife, is the 2020 Honda Civic still there?",
    "We had a baby born in May, is the 2020 Civic safe?",
    "I was born 2 drive the 2020 Civic.",
    "Zip 972661234", "My zip code is 972661234.", "ZIP+4: 972661234", "Stock number 123456789", "stock #123456789", "Stock: 123456789",
    "Zip 97266-1234", "It has 98,400 miles.",
    "BMW 328 - 06/2012", "It costs $12,500. 12/2026 works too.", "I have $12,500 12-2026 at the latest.",
    "The ½ ton — 5’9” ﬁts? ™ 🚗", "Call 21909 9999 for part 21909 9999.", "I was born in Portland and want the 2020 Civic, can you do 12/20?",
    "BMW 328 06-2012", "Is the Camaro SS 350 06-2012 on social media?", "Is it a 328 11\u20112019?", "I have $500 12-2026 and not before.",
  ])("keeps %j as it is", (message) => expect(cleaned(message)).toBe(message));

  test.each([
    ["born 01/02/1980", "[date removed]"],
    ["birthday 1/2/1980", "[date removed]"],
    ["birthdate 1/2/1980", "[date removed]"],
    ["My birthday is January 2, 1980.", "My [date removed]."],
    ["Birthday: 1980", "[date removed]"],
    ["Date of birth:\n01-02-1980", "[date removed]"],
    ["D.O.B. 2nd day of January, 1980", "[date removed]"],
    ["born on: January 2nd 1980, thanks", "[date removed], thanks"],
    ["DOB 1980-01-02", "[date removed]"],
    ["DOB 01021980", "[date removed]"],
    ["born 1–2–1980", "[date removed]"],
    ["born Jan-02-1980", "[date removed]"],
    ["DOB January 2, '80", "[date removed]"],
    ["SSN 123 - 45 - 6789", "SSN [number removed]"],
    ["SSN 123-45-6789", "SSN [number removed]"],
    ["ssn:123456789", "ssn:[number removed]"],
    ["SSN123 45 6789", "SSN[number removed]"],
    ["SSN/DOB 123-45-6789 1/2/1980", "SSN/[date removed]"],
    ["zip 123-45-6789", "zip [number removed]"],
    ["SSN 123.45.6789", "SSN [number removed]"],
    ["SSN 123\u201145\u20116789", "SSN [number removed]"],
    ["SSN 123\u201345-6789", "SSN [number removed]"],
    ["SSN 123-45 6789", "SSN [number removed]"],
    ["SSN 123 45-6789", "SSN [number removed]"],
    ["SSN 123 45\u20116789, thanks", "SSN [number removed], thanks"],
    ["123 45-6789", "[number removed]"],
    ["123 06-6789", "[number removed]"],
    ["123 45-2012", "[number removed]"],
    ["123-06-2012", "[number removed]"],
    ["SSN 123 06-2012", "SSN [number removed]"],
    ["my ssn is: 123 06-2012", "my ssn is: [number removed]"],
    ["Social Security number 123 06-2012", "Social Security number [number removed]"],
    ["my social security number is: 123 06-2012", "my social security number is: [number removed]"],
    ["SS# 123 06-2012", "SS# [number removed]"],
    ["ss #: 123 06-2012", "ss #: [number removed]"],
    ["SS number 123 06-2012", "SS number [number removed]"],
    ["SS No. 123-06 2012", "SS No. [number removed]"],
    ["S.S.N. 123 06-2012", "S.S.N. [number removed]"],
    ["S.S. # 123 06-2012", "S.S. # [number removed]"],
    ["Soc. Sec. No. 123 06-2012", "Soc. Sec. No. [number removed]"],
    ["SSN:\n123 06-2012", "SSN:\n[number removed]"],
    ["My SSN is\n\n 123 06-2012", "My SSN is\n\n [number removed]"],
    ["SS#\n123 06-2012", "SS#\n[number removed]"],
    ["SSN for the credit application is 123 06-2012", "SSN for the credit application is [number removed]"],
    ["S.S. 123 06-2012", "S.S. [number removed]"],
    ["123 06-2012 is my social security number", "[number removed] is my social security number"],
    ["I won't send my SSN.\nIs the BMW 328 06-2012 still there?", "I won't send my SSN.\nIs the BMW [number removed] still there?"],
    ["My SSN. VIN 2G1WF52E959123456 and 123 06-2012", "My SSN. VIN 2G1WF52E959123456 and [number removed]"],
    ["bday 3/4/1975", "[date removed]"],
    ["Date-of-birth 3/4/1975", "[date removed]"],
    ["DOBs 3/4/1975", "[date removed]"],
    ["date  of  birth 3/4/1975", "[date removed]"],
    ["DOB 1980 1 2", "[date removed]"],
    ["born in Portland on 3/4/1975, thanks", "[date removed], thanks"],
    ["I was born in Portland, Oregon on March 4, 1975.", "I was [date removed]."],
    // Nine digits after a label, however they are separated.
    ["ssn 21909 9999", "ssn [number removed]"],
    ["ssn 219-099999", "ssn [number removed]"],
    ["ssn 219_09_9999", "ssn [number removed]"],
    ["ssn 2 1 9 0 9 9 9 9 9", "ssn [number removed]"],
    ["ssn 219\n09\n9999", "ssn [number removed]"],
    ["ssn 219\n\n - 09\n\n - 9999 thanks", "ssn [number removed] thanks"],
    ["ssn 219, 09, and 9999", "ssn [number removed]"],
    ["ssn 219 dash 09 dash 9999", "ssn [number removed]"],
    ["ssn 219\u200b09\u200b9999", "ssn [number removed]"],
    ["ssn (219)09(9999)", "ssn ([number removed])"],
    ["21909 9999 is my social", "[number removed] is my social"],
    ["ssn ２１９０９９９９９", "ssn [number removed]"],
    ["ssn ２１９-０９-９９９９", "ssn [number removed]"],
    ["２１９-０９-９９９９", "[number removed]"],
    ["ＳＳＮ 21909 9999", "SSN [number removed]"],
    ["ssn 21909 9999, 503-555-0100", "ssn [number removed], 503-555-0100"],
    ["503-555-0100\n21909 9999 (ssn)", "503-555-0100\n[number removed] (ssn)"],
    ["(503) 555 0100 ssn 21909 9999 or 1-503-555-0101", "(503) 555 0100 ssn [number removed] or 1-503-555-0101"],
    ["ssn 21909 9999 vin 2G1WF52E959123456", "ssn [number removed] vin 2G1WF52E959123456"],
    ["ssn zip 972661234", "ssn zip [number removed]"],
  ])("cleans %j", (message, expected) => expect(cleaned(message)).toBe(expected));

  test.each([
    ["DOB 1/2/1980\n503-555-0100 call me", "[date removed]\n503-555-0100 call me"],
    ["DOB 1/2/1980 503-555-0100 call me", "[date removed] 503-555-0100 call me"],
    ["DOB 1/2/1980, 5035550100", "[date removed], 5035550100"],
    ["born in 1980 (503) 555-0100", "[date removed] (503) 555-0100"],
    ["DOB January 2, 1980\n12/20 works for me", "[date removed]\n12/20 works for me"],
    ["birthday January 2 503-555-0100", "[date removed] 503-555-0100"],
    ["DOB 1/2/1980 555-0100", "[date removed] 555-0100"],
    ["DOB 1/2/1980\n5550100", "[date removed]\n5550100"],
    ["born January 2, 1980 555-0100", "[date removed] 555-0100"],
    ["birthday 1980 555-0100", "[date removed] 555-0100"],
    ["DOB\nJanuary 1980 555-0100", "[date removed] 555-0100"],
    ["DOB 1/2/1980 1-503-555-0100", "[date removed] 1-503-555-0100"],
    ["DOB 1/2/1980 1 (503) 555-0100", "[date removed] 1 (503) 555-0100"],
    ["born January 2 1-503-555-0100", "[date removed] 1-503-555-0100"],
    ["DOB January 2 1(503) 555-0100", "[date removed] 1(503) 555-0100"],
    ["DOB January 2 15035550100", "[date removed] 15035550100"],
    ["DOB 010280 2015 Focus", "[date removed] 2015 Focus"],
    ["DOB 2 Jan 1980 2020 Civic please", "[date removed] 2020 Civic please"],
  ])("stops after one date in %j", (message, expected) => expect(cleaned(message)).toBe(expected));

  test("cleaning twice changes nothing more", () => {
    for (const message of ["ssn 21909 9999 dob 1980 1 2", "born in Portland on 3/4/1975, ssn 219_09_9999, 503-555-0100"]) {
      expect(cleaned(cleaned(message)!)).toBe(cleaned(message));
    }
  });
});
