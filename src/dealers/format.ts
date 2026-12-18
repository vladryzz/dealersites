import type { DealerConfig, PAGE_PLACEHOLDERS } from "./schema";

/** --ink of the light theme in globals.css. */
const INK = "#0a0a0a";
/** WCAG AA for normal text. */
const AA = 4.5;

/** "(503) 386-2867" -> "tel:+15033862867" (US numbers). */
export function telHref(phone: string): string {
  const digits = phone.replace(/\D/g, "");
  return `tel:+${digits.length === 10 ? `1${digits}` : digits}`;
}

/** Absolute URL on the dealer's own domain. */
export function siteUrl(dealer: DealerConfig, path = "/"): string {
  return new URL(path, `https://${dealer.domains[0]}`).toString();
}

/** For the browser tab's icon: "A&A MOTOR PDX" -> "AA", "Test Motors" -> "TM". */
export function initials(name: string): string {
  return (name.match(/(?<!\p{L})\p{L}/gu) ?? []).slice(0, 2).join("").toUpperCase();
}

export function fullAddress({ address }: DealerConfig): string {
  return `${address.street}, ${address.city}, ${address.state} ${address.zip}`;
}

/** Opens the dealer's address in Google Maps, or the way there from a city. */
export function directionsHref(dealer: DealerConfig, from?: string): string {
  if (from) return `https://www.google.com/maps/dir/?${new URLSearchParams({ api: "1", origin: from, destination: fullAddress(dealer) })}`;
  return `https://maps.google.com/?q=${encodeURIComponent(fullAddress(dealer))}`;
}

/** "09:30" -> "9:30 AM" */
function clockTime(time: string): string {
  const [hour, minute] = time.split(":").map(Number);
  return `${hour % 12 || 12}${minute ? `:${String(minute).padStart(2, "0")}` : ""} ${hour < 12 ? "AM" : "PM"}`;
}

/** Joins consecutive days with the same hours: "Monday to Friday", "10 AM to 6 PM". */
export function groupHours(hours: DealerConfig["hours"]): { days: string; hours: string }[] {
  const groups: { first: string; last: string; hours: string }[] = [];
  for (const { day, open, close } of hours) {
    const text = open && close ? `${clockTime(open)} to ${clockTime(close)}` : "Closed";
    const previous = groups.at(-1);
    if (previous?.hours === text) previous.last = day;
    else groups.push({ first: day, last: day, hours: text });
  }
  return groups.map((g) => ({ days: g.first === g.last ? g.first : `${g.first} to ${g.last}`, hours: g.hours }));
}

/** "Monday to Friday 10 AM to 6 PM, Saturday 10 AM to 3 PM, Sunday closed" */
export function hoursText(hours: DealerConfig["hours"]): string {
  return groupHours(hours)
    .map((g) => `${g.days} ${g.hours === "Closed" ? "closed" : g.hours}`)
    .join(", ");
}

/** The dealer with its own facts in the texts of /about, /faq and the pages for nearby cities, in place of {hours} and so on. */
export function withFacts(dealer: DealerConfig): DealerConfig {
  const facts: Record<(typeof PAGE_PLACEHOLDERS)[number], string> = {
    dealerName: dealer.name,
    phone: dealer.phone,
    address: fullAddress(dealer),
    hours: hoursText(dealer.hours),
  };
  const fill = (text: string) => text.replace(/\{(\w+)\}/g, (_all, name: keyof typeof facts) => facts[name]);
  return {
    ...dealer,
    about: fill(dealer.about),
    faq: dealer.faq.map(({ q, a }) => ({ q, a: fill(a) })),
    nearby: dealer.nearby?.map((city) => ({ ...city, way: fill(city.way) })),
  };
}

const channels = (hex: string) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));

function luminance(hex: string): number {
  const [r, g, b] = channels(hex).map((value) => {
    const c = value / 255;
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

/** WCAG contrast ratio of two #rrggbb colors, 1 to 21. */
export function contrast(a: string, b: string): number {
  const [light, dark] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (light + 0.05) / (dark + 0.05);
}

/** Whether a button of this color can be told from the page and from a grey card (--well in globals.css): 3:1, as WCAG asks. */
export const isVisibleAccent = (color: string) => ["#ffffff", "#f2f2f2"].every((ground) => contrast(color, ground) >= 3);

/** A color mixed with black (0) or white (255), from 0 to 1. */
function mix(color: string, toward: 0 | 255, amount: number): string {
  const mixed = channels(color).map((c) => Math.round(c + (toward - c) * amount));
  return `#${mixed.map((c) => c.toString(16).padStart(2, "0")).join("")}`;
}

/**
 * The dealer's accent as a button's fill, the fill under the pointer, and the text color for both. The configured
 * color is used as is unless no text on it would pass AA; then it is darkened just enough.
 */
export function accentFill(accent: string): { fill: string; hover: string; ink: string } {
  const ink = contrast(accent, "#ffffff") >= AA ? "#ffffff" : INK;
  if (contrast(accent, ink) >= AA) return { fill: accent, hover: mix(accent, ink === INK ? 255 : 0, 0.15), ink };
  let fill = accent;
  for (let step = 1; contrast(fill, "#ffffff") < AA && step <= 50; step++) fill = mix(accent, 0, step / 50);
  return { fill, hover: mix(fill, 0, 0.15), ink: "#ffffff" };
}
