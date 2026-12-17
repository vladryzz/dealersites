import { z } from "zod";
import type { Lead } from "@/generated/prisma/client";
import { carMake } from "./car-makes";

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

const FROM_TWO =
  "two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|thirteen|fourteen|fifteen|sixteen|seventeen|eighteen|nineteen|" +
  "twenty|thirty|forty|fifty|sixty|seventy|eighty|ninety|hundred|thousand|million|grand|k|dozen|zero";
/**
 * Every number in words except "one", also when run together ("elevenfive"). For lowercase text in
 * which known names are already replaced, so "Grand Cherokee" is fine and "two similar cars" is not.
 * "One" is an ordinary word, except next to another number or as an amount.
 */
export const NUMBER_WORDS = new RegExp(
  `\\b(?:(?:one|oh)*(?:${FROM_TWO})(?:${FROM_TWO}|one|oh)*s?|half|halves|quarters?|fivers?|tenners?|dollars?|bucks?|usd|` +
    "one(?: \\w+)? off|(?:one|oh)(?:[\\s,-]+(?:one|oh))+)\\b",
);

/** Money or an amount where a car model should be. "Five Hundred", "Grand Cherokee" and "K-5" are models. */
function isAmount(model: string): boolean {
  const rest = model
    .toLowerCase()
    .replace(/^five hundred$|^grand (?=\p{L})/u, "")
    .replace(/\bk(?=[\s-]*\d)/g, "");
  return /\$|\d\s*(?:k|grand)\b/.test(rest) || NUMBER_WORDS.test(rest);
}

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
    !isAmount(model) &&
    !ABUSE.test(model) &&
    !WEB_ADDRESS.test(model)
  );
}

const TradeInfo = z.object({ year: z.number().int(), make: z.string(), model: z.string(), mileage: z.number().int() });

export type TradeCar = { year: number; make: string; model: string | null; mileage: number };

/**
 * The car a TRADE lead is about, or null without a known make and a sensible year. The make is our own
 * name for it. The model is what the shopper typed, or null if it doesn't look like a model, so it
 * may go to Claude but never into the template. Never has the VIN.
 */
export function tradeCar(lead: Pick<Lead, "type" | "tradeInfo">): TradeCar | null {
  const parsed = TradeInfo.safeParse(lead.tradeInfo);
  if (lead.type !== "TRADE" || !parsed.success) return null;
  const { year, mileage } = parsed.data;
  const typedMake = parsed.data.make.normalize("NFKC").trim();
  const make = carMake(typedMake);
  let model = parsed.data.model.normalize("NFKC").trim();
  if (!make || year < 1900 || year > new Date().getFullYear() + 1) return null;
  // "Ford F-150" typed as the model of a Ford.
  for (const prefix of [make, typedMake]) {
    if (model.toLowerCase().startsWith(`${prefix.toLowerCase()} `)) model = model.slice(prefix.length).trim();
  }
  return { year, make, model: isCarModel(model) ? model : null, mileage };
}

const MONTH =
  "(?:jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sept?(?:ember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)(?![a-z])\\.?";
const SEP = "[\\s./–—-]";
const DAY = "\\d{1,2}(?:\\s?(?:st|nd|rd|th)\\b)?";
const FULL_YEAR = "(?:19|20)\\d\\d";

const MONTH_YEAR = `(?:${FULL_YEAR}|['’]\\d\\d)(?!\\d)`;
const OF = "(?:(?:day\\s+)?of\\s+)?";

/** A whole date with its year. */
const WHOLE_DATE =
  `(?<!\\d)(?:\\d{1,2}[/.-]\\d{1,2}[/.-]\\d\\d|\\d{1,2}\\s*[/.-]\\s*\\d{1,2}\\s*[/.-]\\s*${FULL_YEAR}|${FULL_YEAR}[/.-]\\d{1,2}[/.-]\\d{1,2})(?!\\d)` +
  `|\\b${MONTH}[\\s/-]*(?:the\\s+)?${DAY}(?:\\s*[,/-]\\s*|\\s+)(?:of\\s+)?${MONTH_YEAR}` +
  `|\\b(?:the\\s+)?${DAY}[\\s/.-]*${OF}${MONTH}[\\s,/-]*(?:of\\s+)?${MONTH_YEAR}`;
const DATES = new RegExp(WHOLE_DATE, "gi");

/**
 * US area codes and exchanges start at 2, so "010280 2015" is a date and a car. The "1" before them needs
 * a separator, a bracket or all ten digits: "1980 555-0100" is a year and a phone number.
 */
const NOT_A_PHONE =
  `(?!(?:1(?:${SEP}+|(?=\\(|\\d{10}(?!\\d))))?\\(?[2-9]\\d\\d\\)?${SEP}*[2-9]\\d\\d${SEP}*\\d{4}(?!\\d)|\\d{3}${SEP}\\d{4}(?!\\d))`;
/** Between the parts of a date, on one line. */
const GAP = "[^\\S\\n]*[./,'’–—-]?[^\\S\\n]*['’]?";
const DAY_OR_MONTH = `\\d{1,2}(?!\\d)(?:\\s?(?:st|nd|rd|th)\\b)?`;
/**
 * One date from its first number on, however it is written, complete or not. It ends with the date,
 * because a phone number or the car's year may follow.
 */
const ONE_DATE =
  `${NOT_A_PHONE}(?:${FULL_YEAR}(?:\\s*[/.-]\\s*\\d{1,2}\\s*[/.-]\\s*\\d{1,2}| \\d{1,2} \\d{1,2}|${GAP}${MONTH}${GAP}\\d{1,2})(?!\\d)` +
  `|${DAY_OR_MONTH}(?:${GAP}${OF}${NOT_A_PHONE}(?:${MONTH}|${DAY_OR_MONTH}))?(?:${GAP}(?:of\\s+)?${NOT_A_PHONE}(?:\\d{4}|\\d\\d)(?!\\d))?` +
  "|\\d+)";

/** Text between a keyword and its date. A number we removed, as in "SSN/DOB", may stand there too. */
const WORDS_BETWEEN = `(?:${MONTH}|\\[number removed\\]|[^\\n.!?\\d[]){0,30}?`;

const BIRTH_DATES = new RegExp(
  // "Date of birth": any date or number soon after it.
  `\\b(?:dobs?|d\\.o\\.b\\.?|date(?:[^\\S\\n]+|-)of(?:[^\\S\\n]+|-)birth|birth ?date)(?![a-z])[\\s:.=(–—-]*${WORDS_BETWEEN}${ONE_DATE}` +
    // "Birthday" is also said of a gift or a party, and "born" of a place, so only a whole date counts unless it follows directly.
    `|\\b(?:birth ?day|bday|born)(?![a-z])${WORDS_BETWEEN}(?:${WHOLE_DATE})` +
    // "Born to drive, is the 2020 Civic for sale?" has no date.
    "|\\b(?:born|birth ?day|bday)(?![a-z])(?:['’]s)?[\\s:=(–—-]*(?:(?:on|in|around|about|the|is|was)[\\s:]+)*" +
    `(?:${MONTH}[\\s,/–—-]*(?:of\\s+|the\\s+)?(?:[a-z-]+,?\\s+(?=${FULL_YEAR}))?['’]?(?=\\d)` +
    `|(?=${FULL_YEAR}(?!\\d)|\\d{6,8}(?!\\d)|\\d{1,2}(?:st|nd|rd|th)\\b|\\d{1,2}[\\s/.,–—-]*${OF}(?:\\d|${MONTH}))|['’](?=\\d\\d(?!\\d)))` +
    ONE_DATE,
  "gi",
);

/** Removes dates of birth: those that come with a word that says so. Any other date stays. */
export const removeBirthDates = (text: string) => text.replace(BIRTH_DATES, "[date removed]");

const SPACE = "[^\\S\\n]";
/** Dashes include the non-breaking hyphen and its relatives. */
const SSN_SEPARATORS = ["[-\\u2010-\\u2014]", "\\.", "/"].map((mark) => `${SPACE}*${mark}${SPACE}*`);
/** One tight dash and one space, in either order. "$12,500 12-2026" is a price and a month. */
const MIXED_SSN = ["[-\\u2010-\\u2014]\\d{2}" + SPACE + "+", SPACE + "+\\d{2}[-\\u2010-\\u2014]"].join("|");
/** "SSN", "S.S.", "SS#", "SS number", "Social Security". Not "SS" alone, which is also a Camaro. */
const SSN_LABEL = new RegExp(
  `\\b(?:ssns?|s\\.${SPACE}?s\\.(?:${SPACE}?n)?|s\\.?s\\.?${SPACE}*(?:#|(?:number|num|no)(?![a-z]))|soc(?:ial(?!\\s+(?:media|network))|\\.)?(?:${SPACE}*sec(?:urity)?)?)(?![a-z])`,
  "i",
);
/** "BMW 328 06-2012" and "$500 12-2026" end in a month and a year. */
const NOT_MONTH_AND_YEAR = `(?!${SPACE}+(?:0[1-9]|1[0-2])[-\\u2010-\\u2014](?:19|20)\\d\\d(?!\\d))`;
/** Three groups: "123-45-6789", "123 - 45 - 6789", "123.45.6789", "123-45 6789". */
const threeGroups = (unless: string) =>
  new RegExp(
    `(?<!\\d)\\d{3}(?:${[...SSN_SEPARATORS, `${SPACE}+`].map((between) => `${between}\\d{2}${between}`).join("|")}|(?<!\\d,\\d{3})${unless}(?:${MIXED_SSN}))\\d{4}(?!\\d)`,
    "g",
  );
const CLEAR_SSN = threeGroups(NOT_MONTH_AND_YEAR);
const ANY_SSN = threeGroups("");

/**
 * Finds Social Security numbers written in groups. One can look like a car with its month and year: that
 * stays, unless the message mentions such a number. Then better a car too few than a number too many.
 */
export const groupedSsnIn = (message: string) => (SSN_LABEL.test(message) ? ANY_SSN : CLEAR_SSN);

/** A whole US phone number with its area code. Area codes and exchanges start at 2. */
const PHONE = "(?:1[\\s().-]+)?\\(?[2-9]\\d\\d\\)?[\\s.-]*[2-9]\\d\\d[\\s.-]*\\d{4}(?!\\d)";
/** Anything short without a letter or digit: spaces, lines, dashes, underscores. Or a word that people say for one. */
const ANY_SEPARATOR = "(?:[^\\p{L}\\d]|(?<!\\p{L})(?:dash|hyphen|minus|dot|slash|space|and|then)(?!\\p{L})){0,8}";
const PHONE_OR_NINE = new RegExp(`(?<!\\d)(${PHONE})|(?<!\\d)\\d(?:${ANY_SEPARATOR}(?!${PHONE})\\d){8}(?!\\d)`, "giu");

/**
 * In a message that mentions a Social Security number: any nine digits, however they are separated. Only a phone number
 * stays. A price or a date may go too: better that than the number.
 */
export const removeAnySsn = (text: string, message: string) =>
  SSN_LABEL.test(message) ? text.replace(PHONE_OR_NINE, (match, phone?: string) => (phone ? match : "[number removed]")) : text;

/** The shopper's own address, also with spaces in it or with "[at]" and "dot" written out. */
function emailPattern(email: string): RegExp {
  const signs: Record<string, string> = {
    "@": "(?:@|[[({<]\\s*(?:at|@)\\s*[\\])}>]|at)",
    ".": "(?:\\.|[[({<]\\s*(?:dot|\\.)\\s*[\\])}>]|dot)",
  };
  const pattern = [...email].map((char) => signs[char] ?? escapeRegExp(char)).join("\\s*");
  return new RegExp(`(?<![\\p{L}\\d])${pattern}(?![\\p{L}\\d])`, "giu");
}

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
      .replace(groupedSsnIn(text), removed)
      .replace(/(?<!\d)\d{9}(?!\d)/g, removed)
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
  const words = [whole, ...whole.split(/\s+/).filter((word) => word.length > 2)];
  const anyWord = words.map(escapeRegExp).join("|");
  const first = firstName.normalize("NFKC").trim().split(/\s+/).map(escapeRegExp).join("\\s+");

  let result = text;
  if (first) result = result.replace(new RegExp(`(${start}${first}(?:\\s+\\p{L}\\.?)?\\s+)(?:${anyWord})${end}`, "giu"), `$1${removed}`);
  result = result
    .replace(new RegExp(`(${start}(?:mr|mrs|ms|miss|dr|name is|name's|this is|i am|i'm|surname|last name)[.:]?\\s+)${escapeRegExp(whole)}${end}`, "giu"), `$1${removed}`)
    // A line of its own, as under a message.
    .replace(new RegExp(`^([\\s–—-]*)${escapeRegExp(whole)}([\\s.,]*)$`, "gimu"), `$1${removed}$2`);
  // A capital in the middle of a sentence. Says nothing if the whole message is in capitals.
  // "I want a Ford truck" from Mr. Ford is about the car.
  const notMakes = words.filter((word) => !carMake(word)).map(escapeRegExp).join("|");
  if (!notMakes || !/\p{Ll}/u.test(text)) return result;
  return result.replace(new RegExp(`(?<=[^\\s.!?][ \\t]+)(?:${notMakes})${end}`, "giu"), (match) =>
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
  if (ownEmail) text = text.replace(emailPattern(ownEmail), "[email removed]");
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
  return removeLastName(removeNumbers(removeBirthDates(text.replace(DATES, "[date removed]"))), lead);
}
