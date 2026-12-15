import type { DealerConfig } from "./schema";

const INK = "#1d1b17";

/** "(503) 386-2867" -> "tel:+15033862867" (US numbers). */
export function telHref(phone: string): string {
  const digits = phone.replace(/\D/g, "");
  return `tel:+${digits.length === 10 ? `1${digits}` : digits}`;
}

/** Absolute URL on the dealer's own domain. */
export function siteUrl(dealer: DealerConfig, path = "/"): string {
  return new URL(path, `https://${dealer.domains[0]}`).toString();
}

export function fullAddress({ address }: DealerConfig): string {
  return `${address.street}, ${address.city}, ${address.state} ${address.zip}`;
}

export function directionsHref(dealer: DealerConfig): string {
  const query = new URLSearchParams({ api: "1", destination: `${dealer.name}, ${fullAddress(dealer)}` });
  return `https://www.google.com/maps/dir/?${query}`;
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

function luminance(hex: string): number {
  const [r, g, b] = [1, 3, 5].map((i) => {
    const c = parseInt(hex.slice(i, i + 2), 16) / 255;
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

/** Text color for use on the dealer's accent: white or ink, whichever contrasts more. */
export function accentInk(accent: string): string {
  const onWhite = 1.05 / (luminance(accent) + 0.05);
  const onInk = (luminance(accent) + 0.05) / (luminance(INK) + 0.05);
  return onWhite >= onInk ? "#ffffff" : INK;
}
