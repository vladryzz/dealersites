import { platformHost } from "@/auth/platform";
import type { DealerConfig } from "@/dealers/schema";
import type { Lead, Vehicle } from "@/generated/prisma/client";
import { formatMiles, formatPrice, vehicleTitle } from "@/inventory/format";
import { formatMoment, LEAD_TYPES } from "@/portal/format";
import { LINE_BREAK, messageForDealer, oneLine, tradeDetails } from "./details";

/** Marks text that somebody else wrote, so nothing in it can pass for a line of ours. */
const quote = (text: string) => text.split(LINE_BREAK).map((line) => `> ${line}`.trimEnd()).join("\n");

const section = (title: string, ...lines: (string | null | false | undefined)[]) =>
  [title, ...lines.filter(Boolean)].join("\n");

/** A page of the portal, which asks for the login first. Null if the platform's domain isn't set. */
export function portalUrl(path: "" | `/leads/${string}`): string | null {
  const host = platformHost();
  return host && `https://${host}/portal${path}`;
}

function carSection(lead: Lead, vehicle: Vehicle | null): { title: string; text: string } | null {
  const trade = tradeDetails(lead);
  if (trade) {
    const title = oneLine(`${trade.year} ${trade.make} ${trade.model}`);
    const text = section(
      "CAR TO SELL OR TRADE IN",
      title,
      `Mileage: ${formatMiles(trade.mileage) ?? "0 miles"}`,
      `VIN: ${trade.vin ? oneLine(trade.vin) : "not given"}`,
    );
    return { title, text };
  }
  if (!vehicle) return null;
  const title = oneLine(vehicleTitle(vehicle));
  const miles = formatMiles(vehicle.mileage);
  const text = section(
    lead.type === "FINANCE" ? "CAR THEY WANT TO FINANCE" : "CAR THEY ASKED ABOUT",
    title,
    `VIN: ${vehicle.vin}`,
    vehicle.stockNumber && `Stock number: ${vehicle.stockNumber}`,
    `Price: ${formatPrice(vehicle.price) ?? "Call for price"}`,
    miles && `Mileage: ${miles}`,
    vehicle.status === "SOLD" && "This car is marked as sold.",
  );
  return { title, text };
}

/**
 * The email that tells the dealer about a lead. It has everything we know except what a credit
 * application holds, so a lead is never lost even if the reply and DealerCenter both failed.
 */
export function buildAlert({ lead, vehicle, dealer, willRetry }: {
  /** With the state its reply and ADF have now. An ADF text that is still kept may have been delivered. */
  lead: Lead;
  vehicle: Vehicle | null;
  dealer: DealerConfig;
  /** Whether a step that failed will be tried again. */
  willRetry: boolean;
}): { subject: string; text: string } {
  const name = oneLine(`${lead.firstName} ${lead.lastName}`);
  const car = carSection(lead, vehicle);
  const message = messageForDealer(lead);
  const portal = portalUrl(`/leads/${lead.id}`);

  const blocks = [
    `A new lead from the ${dealer.name} website, sent on ${formatMoment(lead.createdAt, dealer.timeZone)}.`,
    lead.replyStatus !== "SENT" &&
      `${
        lead.replyUnclear
          ? "NOT CONFIRMED: We could not confirm that the shopper got our reply."
          : "NOT ANSWERED: The shopper has NOT been answered yet."
      } Please contact them yourself.${willRetry ? " We will keep trying to send the automatic reply." : ""}`,
    lead.adfStatus !== "SENT" &&
      (lead.adfText !== null
        ? `NOT CONFIRMED: We could not confirm that DealerCenter got this lead. ${willRetry ? "We will keep trying for up to two hours. " : ""}Please look in DealerCenter before you add it yourself.`
        : `NOT IN DEALERCENTER: DealerCenter has NOT received this lead. ${willRetry ? "We will keep trying. If it isn't there in two hours, please add it yourself." : "Please add it yourself."}`),
    `Press Reply to write to the shopper at ${lead.email}.`,
    section(
      "CONTACT",
      `Name: ${name}`,
      `Email: ${lead.email}`,
      `Phone: ${lead.phone ? oneLine(lead.phone) : "not given"}`,
      `Agreed to texts: ${lead.smsConsent ? "yes" : "no"}`,
    ),
    lead.type === "FINANCE" &&
      section(
        "CREDIT APPLICATION",
        "Credit application received. Its details are never sent by email.",
        portal ? `Open it here: ${portal}` : "Open it in the dealer portal.",
      ),
    car?.text,
    message && section("MESSAGE", quote(message)),
    lead.replyStatus === "SENT" &&
      section("REPLY WE SENT TO THE SHOPPER", quote(`Subject: ${lead.replySubject}\n\n${lead.replyText}`)),
  ];
  return {
    subject: `New lead (${LEAD_TYPES[lead.type]}): ${name}${car ? ` — ${car.title}` : ""}`,
    text: blocks.filter(Boolean).join("\n\n"),
  };
}
