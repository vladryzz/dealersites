import { z } from "zod";
import type { Lead } from "@/generated/prisma/client";
import { isCarMake } from "./car-makes";

// Everything here was typed by a stranger, and the reply goes to whatever address they typed. These
// functions decide what may be repeated in an email and what may be sent to Claude.

export const escapeRegExp = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** "evil.com", "evil . com", "www evil com", "evil dot com" */
const WEB_ADDRESS =
  /www|https?|\p{L}{2,}\.\p{L}{2,}|\.\s*(?:com|net|org|io|co|ly|gl|me|us|ru|cn|info|biz|xyz|top|app|shop|site|online|link)(?!\p{L})|(?<!\p{L})dot\s+(?:com|net|org)/iu;

/** Threats and abuse. Also used on whole emails, so only words with no place in a dealer's reply. */
export const ABUSE =
  /\b(?:kill(?:s|ed|er|ers|ing)?|murder\w*|die|dies|died|dying|dead|rape\w*|bomb\w*|stab|shoot you|hurt you|hate you|hunt you|watching you|find you(?! (?:an?|the|one|some|something|another)\b)|where you live|kidnap\w*|stupid|idiots?|morons?|ugly|losers?|pathetic|disgusting|worthless|scum|trash|filthy|liars?|thie(?:f|ves)|fraud\w*|scam\w*|stolen|hospital|arrested|nazis?|retard\w*|fag(?:s|got\w*)?|nigg\w*|bitch\w*|whores?|sluts?|cunts?|assholes?|bastards?|fuck\w*|shit(?:s|ty)?|crap)\b/i;

/** Words that make a sentence. A name or car model with one of these in it is a message instead. */
const SENTENCE_WORDS = new Set(
  (
    "i you your yours we our us me they them their he she him her his it its this that these those the and or but if so " +
    "is are was were am been being has have had having do does did done not no yes never will would shall should could must " +
    "to of at for from with without about into on off in out who what when where why how all any every here there now soon then " +
    "kill hurt find found get got give gave take took make made pay paid send sent buy sell come came go goes going know knew " +
    "want need owe love hate like say said tell told call click visit see saw look watch win won lose lost stop start run " +
    "leave left die eat suck shut burn beat steal claim confirm verify reply urgent warning alert free money cash prize"
  ).split(" "),
);
/** These are also common first names, so on their own they are fine. */
const ALSO_NAMES = new Set(["will", "my", "so", "in", "her", "do", "see", "won", "love"]);

const wordsOf = (text: string) => text.toLowerCase().split(/[^\p{L}\p{M}\d]+/u).filter(Boolean);

/** The first name if it looks like one, or null. A last name typed into the same box is removed. */
export function cleanFirstName(lead: Pick<Lead, "firstName" | "lastName">): string | null {
  const typed = lead.firstName.normalize("NFKC").trim();
  const last = lead.lastName.normalize("NFKC").trim();
  const withoutLast = last
    ? typed.replace(new RegExp(`(?<![\\p{L}\\p{M}])${escapeRegExp(last)}(?![\\p{L}\\p{M}])`, "giu"), "").replace(/ {2,}/g, " ").trim()
    : typed;
  const name = withoutLast || typed;
  const words = wordsOf(name);
  const isLatin = /^[\p{Script=Latin}\p{M}\P{L}]+$/u.test(name);
  const isSentence = words.some((word) => SENTENCE_WORDS.has(word)) && !(words.length === 1 && ALSO_NAMES.has(words[0]));
  const looksLikeName =
    name.length <= 40 &&
    words.length <= 3 &&
    // The word lists are English, so a name in another script gets one short word.
    (isLatin || (words.length === 1 && name.length <= 15)) &&
    /^\p{L}[\p{L}\p{M} '’.-]*$/u.test(name) &&
    // A period only ends an initial or a short title: "J.R.", "St. John".
    !/\p{L}{4,}\./u.test(name) &&
    // "IWillFindYou"
    !/\p{Ll}\p{Lu}.*\p{Ll}\p{Lu}/u.test(name) &&
    !isSentence &&
    !ABUSE.test(name) &&
    !WEB_ADDRESS.test(name);
  return looksLikeName ? name : null;
}

function isCarModel(model: string): boolean {
  const words = wordsOf(model);
  return (
    model.split(/\s+/).length <= 3 &&
    words.every((word) => word.length <= 12) &&
    /^[\p{L}\d][\p{L}\p{M}\d '’.&-]*$/u.test(model) &&
    model.replace(/\D/g, "").length <= 5 && // more would be a phone number
    !/(?=\S*\d)\S{11}/.test(model) && // a VIN or other code
    // "IS 250" and "I 3" are cars.
    !words.some((word) => SENTENCE_WORDS.has(word) && word !== "is" && word !== "i") &&
    !ABUSE.test(model) &&
    !WEB_ADDRESS.test(model)
  );
}

const TradeInfo = z.object({ year: z.number().int(), make: z.string(), model: z.string(), mileage: z.number().int() });

export type TradeCar = z.infer<typeof TradeInfo>;

/** The car a TRADE lead is about, or null if it isn't recognizably a car. Never has the VIN. */
export function tradeCar(lead: Pick<Lead, "type" | "tradeInfo">): TradeCar | null {
  const parsed = TradeInfo.safeParse(lead.tradeInfo);
  if (lead.type !== "TRADE" || !parsed.success) return null;
  const { year, mileage } = parsed.data;
  const make = parsed.data.make.normalize("NFKC").trim();
  const model = parsed.data.model.normalize("NFKC").trim();
  return isCarMake(make) && isCarModel(model) ? { year, make, model, mileage } : null;
}

const MONTH = "(?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\\.?";
const SEP = "[\\s./–—-]";

/** A date with a year, or anything after "born" or "date of birth". */
const DATES = new RegExp(
  "(?<!\\d)(?:\\d{1,2}[/.-]\\d{1,2}[/.-](?:(?:19|20)\\d\\d|\\d\\d)|(?:19|20)\\d\\d[/.-]\\d{1,2}[/.-]\\d{1,2})(?!\\d)" +
    `|\\b${MONTH}\\s+\\d{1,2}(?:st|nd|rd|th)?,?\\s+(?:19|20)\\d\\d\\b|\\b\\d{1,2}(?:st|nd|rd|th)?\\s+${MONTH},?\\s+(?:19|20)\\d\\d\\b` +
    "|\\b(?:dob|d\\.o\\.b\\.?|date of birth|birth ?da(?:te|y)|born)\\b[^\\n.!?\\d]{0,30}\\d[\\d\\s/.,-]*",
  "gi",
);

const YEAR = /^(?:19|20)\d\d$/;

/** Phone, Social Security and card numbers. Price ranges and lists of years are left alone. */
function removeNumbers(text: string): string {
  const removed = "[number removed]";
  return (
    text
      // Card numbers, unless the groups are all years.
      .replace(/(?<!\d)(?:\d{4}[ -]?){3}\d{4}(?!\d)|(?<!\d)\d{4}[ -]?\d{6}[ -]?\d{5}(?!\d)/g, (match) =>
        match.split(/[ -]/).every((group) => YEAR.test(group)) ? match : removed,
      )
      .replace(/(?<!\d)(?:\d{9}|\d{3}[\s./-]\d{2}[\s./-]\d{4})(?!\d)/g, removed)
      .replace(/\+\d[\d\s()./–—-]{7,}\d/g, removed)
      .replace(new RegExp(`(?<!\\d)(?:1${SEP}*)?\\(?\\d{3}\\)?${SEP}*\\d{3}${SEP}*\\d{4}(?!\\d)`, "g"), removed)
      .replace(new RegExp(`(?<!\\d)\\d(?:${SEP}\\d){6,}(?!\\d)`, "g"), removed)
      // Seven digits. "500-1000" is a price range and "300 2014" a car with its year.
      .replace(/(?<![\d$])(\d{3})([\s./–—-]?)(\d{4})(?!\d)/g, (match, first: string, separator: string, second: string) =>
        (/00$/.test(second) && /[05]0$/.test(first)) || (separator === " " && YEAR.test(second)) ? match : removed,
      )
  );
}

/** The last name, only where it is clearly a name: "Is it black?" from Mr. Black stays as it is. */
function removeLastName(text: string, { firstName, lastName }: Pick<Lead, "firstName" | "lastName">): string {
  const whole = lastName.normalize("NFKC").trim();
  if (!whole) return text;
  const removed = "[last name removed]";
  const end = "(?![\\p{L}\\p{M}])";
  const start = "(?<![\\p{L}\\p{M}])";
  const anyWord = [whole, ...whole.split(/\s+/).filter((word) => word.length > 2)].map(escapeRegExp).join("|");
  const first = firstName.normalize("NFKC").trim().split(/\s+/).map(escapeRegExp).join("\\s+");

  let result = text;
  if (first) result = result.replace(new RegExp(`(${start}${first}(?:\\s+\\p{L}\\.?)?\\s+)(?:${anyWord})${end}`, "giu"), `$1${removed}`);
  result = result
    .replace(new RegExp(`(${start}(?:mr|mrs|ms|miss|dr|name is|name's|this is|i am|i'm|surname|last name)[.:]?\\s+)${escapeRegExp(whole)}${end}`, "giu"), `$1${removed}`)
    // A line of its own, as under a message.
    .replace(new RegExp(`^([\\s–—-]*)${escapeRegExp(whole)}([\\s.,]*)$`, "gimu"), `$1${removed}$2`);
  // A capital in the middle of a sentence. Says nothing if the whole message is in capitals.
  if (!/\p{Ll}/u.test(text)) return result;
  return result.replace(new RegExp(`(?<=[^\\s.!?][ \\t]+)(?:${anyWord})${end}`, "giu"), (match) =>
    /^\p{Lu}/u.test(match) ? removed : match,
  );
}

/**
 * The message without the contact details and identity numbers people put in one. The privacy page
 * promises that only the first name and the question itself reach Claude.
 */
export function messageForClaude(lead: Pick<Lead, "type" | "message" | "firstName" | "lastName" | "email" | "phone">): string | null {
  // Anything written with a credit application belongs to the application.
  if (!lead.message || lead.type === "FINANCE") return null;
  let text = lead.message.normalize("NFKC");

  const ownEmail = lead.email.trim();
  if (ownEmail) text = text.replace(new RegExp(escapeRegExp(ownEmail), "gi"), "[email removed]");
  text = text
    .replace(/\S+@\S+/g, "[email removed]")
    .replace(/\S+\s*(?:\(at\)|\[at\]|\bat\b)\s*\S+\s*(?:\(dot\)|\[dot\]|\bdot\b)\s*(?:com|net|org|edu|gov)\b/gi, "[email removed]")
    .replace(/(?<![a-z\d])(?=[a-z]*\d)[a-hj-npr-z\d]{17}(?![a-z\d])/gi, "[VIN removed]");

  // The shopper's own phone, however it is written, with or without the country or area code.
  const ownPhone = (lead.phone ?? "").replace(/\D/g, "");
  for (const digits of [`1${ownPhone.slice(-10)}`, ownPhone, ownPhone.slice(-10), ownPhone.slice(-7)]) {
    if (ownPhone.length >= 7) {
      text = text.replace(new RegExp(`(?<!\\d)\\+?\\(?${digits.split("").join("[\\s()./–—-]*")}(?!\\d)`, "g"), "[number removed]");
    }
  }
  return removeLastName(removeNumbers(text.replace(DATES, "[date removed]")), lead);
}
