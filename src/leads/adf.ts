import { siteUrl } from "@/dealers/format";
import type { DealerConfig } from "@/dealers/schema";
import type { Lead, Vehicle } from "@/generated/prisma/client";
import { messageForDealer, tradeDetails } from "./details";
import { platformUrl } from "./platform-url";

// ADF 1.0, the format dealership systems read leads in. The order of the elements is fixed by its
// document type definition: https://adfxml.info/adf_spec.pdf

/** Everything XML 1.0 does not allow, even escaped. */
const NOT_XML = /[^\t\n\r\u{20}-\u{D7FF}\u{E000}-\u{FFFD}\u{10000}-\u{10FFFF}]/gu;
const ENTITIES: Record<string, string> = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&apos;" };

/** Also writes non-ASCII as numbers, because the ADF standard warns that a plain email body may not keep UTF-8. */
const escapeXml = (text: string) =>
  text
    .replace(NOT_XML, "")
    .replace(/[&<>"']/g, (char) => ENTITIES[char])
    .replace(/[^\x00-\x7f]/gu, (char) => `&#${char.codePointAt(0)};`);

type Value = string | number | null | undefined;

/** One element, or nothing at all when there is no value. `tag` may carry attributes. */
function element(tag: string, value: Value): string {
  if (value === null || value === undefined || value === "") return "";
  return `<${tag}>${escapeXml(String(value))}</${tag.split(" ")[0]}>`;
}
const group = (tag: string, ...children: string[]) =>
  [`<${tag}>`, ...children.filter(Boolean), `</${tag.split(" ")[0]}>`].join("\n");

function vehicleElement(lead: Lead, vehicle: Vehicle | null): string {
  const trade = tradeDetails(lead);
  if (trade) {
    return group(
      'vehicle interest="trade-in" status="used"',
      element("year", trade.year),
      element("make", trade.make),
      element("model", trade.model),
      element("vin", trade.vin),
      element('odometer units="mi"', trade.mileage),
    );
  }
  if (!vehicle) return "";
  return group(
    'vehicle interest="buy" status="used"',
    element("year", vehicle.year),
    element("make", vehicle.make),
    element("model", vehicle.model),
    element("vin", vehicle.vin),
    element("stock", vehicle.stockNumber),
    element("trim", vehicle.trim),
  );
}

const REQUEST: Record<Lead["type"], string> = {
  VEHICLE: "Question about a vehicle.",
  TRADE: "Wants to sell or trade in a car.",
  CONTACT: "Message from the contact form.",
  FINANCE: "Credit application received.",
};

/** The rest of an application never goes into an email. This is how the dealer's people get to it. */
function whereTheApplicationIs(lead: Lead): string {
  const address = platformUrl(`/portal/leads/${lead.id}`);
  return address ? `Open the whole application here, with your login: ${address}` : "Open the whole application in the website's dealer portal.";
}

/**
 * The lead as ADF. Without a vehicle there is no vehicle element, although the standard asks for one:
 * an invented car would be worse.
 */
export function buildAdf(lead: Lead, vehicle: Vehicle | null, dealer: DealerConfig): string {
  const message = messageForDealer(lead);
  // The message comes last, so that nothing in it can pass for one of our own lines.
  const comments = [
    REQUEST[lead.type],
    lead.type === "FINANCE" && whereTheApplicationIs(lead),
    !tradeDetails(lead) && vehicle?.status === "SOLD" && "This car is marked as sold.",
    `Agreed to texts: ${lead.smsConsent ? "yes" : "no"}`,
    message && `The shopper wrote:\n${message}`,
  ];
  const website = siteUrl(dealer);
  const prospect = group(
    'prospect status="new"',
    element(`id sequence="1" source="${escapeXml(dealer.domains[0])}"`, lead.id),
    element("requestdate", lead.createdAt.toISOString().replace(/\.\d+Z$/, "+00:00")),
    vehicleElement(lead, vehicle),
    group(
      "customer",
      group(
        "contact",
        element('name part="first"', lead.firstName),
        element('name part="last"', lead.lastName),
        element("email", lead.email),
        element("phone", lead.phone),
      ),
      element("comments", comments.filter(Boolean).join("\n")),
    ),
    group(
      "vendor",
      element("vendorname", dealer.name),
      element("url", website),
      group("contact", element('name part="full" type="business"', dealer.name), element("phone", dealer.phone)),
    ),
    group("provider", element("name", `${dealer.name} website`), element("url", website)),
  );
  return ['<?xml version="1.0" encoding="UTF-8"?>', '<?adf version="1.0"?>', group("adf", prospect), ""].join("\n");
}
