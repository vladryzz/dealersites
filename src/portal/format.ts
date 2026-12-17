import { dealerToday } from "@/credit/schema";

/** "9 s", "4 min", "3 h", "2 days". Seconds round up, so a late reply never looks like one in time. */
export function formatDuration(ms: number): string {
  const seconds = Math.ceil(ms / 1000);
  if (seconds < 120) return `${seconds} s`;
  const minutes = Math.round(seconds / 60);
  if (minutes < 120) return `${minutes} min`;
  const hours = Math.round(minutes / 60);
  return hours < 48 ? `${hours} h` : `${Math.round(hours / 24)} days`;
}

const DAY_MS = 24 * 60 * 60 * 1000;
/** Some versions of Intl put a narrow space before AM and PM. */
const inZone = (date: Date, timeZone: string, options: Intl.DateTimeFormatOptions) =>
  new Intl.DateTimeFormat("en-US", { timeZone, ...options }).format(date).replace(/ /g, " ");

/** "Today, 9:41 AM", "Dec 3, 9:41 AM", all in the dealership's time zone. */
export function formatTime(date: Date, timeZone: string, now = new Date()): string {
  const day = dealerToday(timeZone, date);
  const today = dealerToday(timeZone, now);
  const yesterday = new Date(Date.parse(today) - DAY_MS).toISOString().slice(0, 10);
  const time = inZone(date, timeZone, { hour: "numeric", minute: "2-digit" });
  if (day === today) return `Today, ${time}`;
  if (day === yesterday) return `Yesterday, ${time}`;
  return `${formatDay(date, timeZone, day.slice(0, 4) !== today.slice(0, 4))}, ${time}`;
}

/** The same within a sentence: "today, 9:41 AM". */
export const formatTimeWithin = (date: Date, timeZone: string, now = new Date()) =>
  formatTime(date, timeZone, now).replace(/^(Today|Yesterday)/, (day) => day.toLowerCase());

/** "Dec 3, 9:41 AM PST", for an email: it may be read days later and somewhere else. */
export const formatMoment = (date: Date, timeZone: string) =>
  inZone(date, timeZone, { month: "short", day: "numeric", hour: "numeric", minute: "2-digit", timeZoneName: "short" });

/** "Dec 3" or "Dec 3, 2026". */
export const formatDay = (date: Date, timeZone: string, withYear = true) =>
  inZone(date, timeZone, { month: "short", day: "numeric", ...(withYear && { year: "numeric" }) });

/** What a lead is about, for somebody who sells cars. */
export const LEAD_TYPES = { VEHICLE: "Car question", FINANCE: "Financing", TRADE: "Trade-in", CONTACT: "Message" };
