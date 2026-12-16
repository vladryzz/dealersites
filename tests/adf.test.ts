import { DOMParser, onWarningStopParsing, type Element } from "@xmldom/xmldom";
import { describe, expect, test } from "vitest";
import { getDealer } from "@/dealers";
import type { Lead, Vehicle } from "@/generated/prisma/client";
import { buildAdf } from "@/leads/adf";
import { car, focus, lead } from "./helpers/reply";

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
});
