import type { Vehicle } from "@/generated/prisma/client";
import type { ReplyContext } from "./reply";
import { ABUSE, cleanFirstName, escapeRegExp, NUMBER_WORDS, tradeCar } from "./shopper";

/*
 * The first of two checks on a reply that Claude wrote; `reviewDraft` is the second. This one is
 * plain code, so it cannot be talked round, and it covers what can be decided exactly:
 *
 *   1. Facts we know (dealer, cars, hours) are replaced by plain words such as "askedcar".
 *   2. After that no digit may be left, so every number has to be one of those facts. The
 *      same goes for numbers in words, from two up.
 *   3. Only plain keyboard characters may be left, which rules out markup, emoji and lookalikes.
 *   4. A few phrases that are always wrong are refused, and a sold car may hardly be mentioned.
 *
 * Don't add phrases here to catch hints and paraphrases. They never end, they reject good replies,
 * and judging meaning is the reviewer's job.
 */

export type Verdict = { ok: true } | { ok: false; reason: string };

/** A car as it may be named in a reply; trades have no trim and may have no model. */
type Named = Pick<Vehicle, "year" | "make" | "mileage"> & { model: string | null; trim?: string | null };

/** Matches the text with any spacing, and with or without its hyphens. */
const loose = (text: string) =>
  escapeRegExp(text.trim())
    .replace(/\s+/g, "\\s+")
    .replace(/-/g, "[\\s-]?");
const standalone = (pattern: string) => new RegExp(`(?<![\\p{L}\\d])(?:${pattern})(?![\\p{L}\\d])`, "giu");

/** What some cars are called in place of their model: the BMW 3 Series with the trim "328i xDrive" is a "BMW 328i". */
const TRIM_CODE = /^[a-z]{0,3}[\s-]?\d{3}[a-z]{0,2}(?![a-z\d])/i;

/** "2020 Honda Civic EX", "Honda Civic", "2020 Civic"... longest first. Never a bare number. */
function carNames({ year, make, model, trim }: Named): string[] {
  if (!model) return [];
  const models = trim ? [`${model} ${trim}`, model] : [model];
  const code = trim && TRIM_CODE.exec(trim)?.[0];
  if (code) models.push(trim, code, code.replace(/\s/, ""));
  return models
    .flatMap((m) => [`${year} ${make} ${m}`, `${year} ${m}`, `${make} ${m}`, m])
    .filter((name) => /\p{L}/u.test(name));
}

/** What may follow a year and make when no model does. */
const NO_MODEL =
  "(?=\\s*(?:[.,!?;:)\"'\\n]|$)|\\s+(?:and|is|has|was|that|which|with|you|we|our|here|at|in|for|to|on|from|when|so|but|or|today|sold)\\b)";

function replaceCars(text: string, cars: { car: Named; word: string; names?: string[] }[]): string {
  const names = cars.flatMap(({ car, word, names = carNames(car) }) => names.map((name) => ({ name, word })));
  names.sort((a, b) => b.name.length - a.name.length);
  let result = text;
  for (const { name, word } of names) result = result.replace(standalone(loose(name)), word);
  for (const { car, word } of cars) {
    // "2015 Ford" alone, but not the start of another car: "2015 Ford Mustang".
    result = result.replace(new RegExp(`${standalone(loose(`${car.year} ${car.make}`)).source}${NO_MODEL}`, "giu"), word);
    if (car.mileage > 0) {
      const miles = `${car.mileage}|${car.mileage.toLocaleString("en-US")}`;
      result = result
        .replace(standalone(`(?:${miles})[\\s-]*(?:miles?|mi)`), "knownmiles")
        .replace(standalone(`(mileage|odometer)((?:\\s+(?:is|of|at|reads|shows))*)\\s+(?:${miles})`), "$1$2 knownmiles");
    }
  }
  return result;
}

/**
 * A similar car can have the same name as the asked-about one. It is the similar one when the text
 * calls it "another" or gives its mileage with it.
 */
function replaceNamesakes(text: string, similar: Vehicle[]): string {
  let result = text;
  for (const car of similar) {
    const names = carNames(car).map(loose).join("|");
    result = result.replace(standalone(`another\\s+(?:${names})`), "another othercar");
    if (car.mileage > 0) {
      const miles = `(?:${car.mileage}|${car.mileage.toLocaleString("en-US")})[\\s-]*(?:miles?|mi)`;
      result = result.replace(standalone(`(?:${names})((?:,|\\s+(?:with|which|that|has|at|and))*)\\s+${miles}`), "othercar$1 knownmiles");
    }
  }
  return result;
}

/** "4WD", "8-Speed Automatic" or just "8-speed", if the car's data says so. Anything without a digit needs no replacing. */
function replaceSpecs(text: string, { drivetrain, transmission, fuel, exteriorColor }: Vehicle): string {
  const values = [drivetrain, transmission, fuel, exteriorColor].flatMap((value) => (value ? [value, ...value.split(/\s+/)] : []));
  return values
    .filter((value) => /\d/.test(value) && /\p{L}/u.test(value))
    .reduce((result, value) => result.replace(standalone(loose(value)), "knownspec"), text);
}

const DAY = "(?:mon|tue|wed|thu|fri|sat|sun)[a-z]*";
const DAYS = `(?:(?<first>${DAY})(?:\\s*(?:to|through|thru|and|&|-)\\s*(?<last>${DAY}))?|(?<weekdays>weekdays))`;
const TIMES =
  "(?<openHour>\\d{1,2})(?::(?<openMinute>\\d\\d))?\\s*(?:(?<openHalf>[ap])(?:m\\b|\\.m\\b\\.?))?\\s*(?:to|until|through|and|-)\\s*" +
  "(?<closeHour>\\d{1,2})(?::(?<closeMinute>\\d\\d))?\\s*(?<closeHalf>[ap])(?:m\\b|\\.m\\b\\.?)";

/** What may stand between a day and its hours: "On Saturday we are open from 10 AM to 3 PM." */
const ARE_OPEN = "(?:we(?:'re| are)(?: here| open)?|our hours are|you can (?:stop by|come by|visit)(?: us)?)";

/** Replaces opening hours that match the dealer's. Wrong hours keep their digits and are rejected. */
function replaceHours(text: string, hours: ReplyContext["dealer"]["hours"]): string {
  const dayIndex = (day: string) => hours.findIndex((h) => h.day.slice(0, 3).toLowerCase() === day.slice(0, 3).toLowerCase());
  const isTime = (time: string | undefined, hour: string, minute = "00", half?: string) => {
    if (!time) return false;
    const [h, m] = time.split(":").map(Number);
    return Number(hour) === (h % 12 || 12) && Number(minute) === m && (!half || half.toLowerCase() === (h < 12 ? "a" : "p"));
  };
  const check = (match: string, ...args: unknown[]) => {
    const g = args.at(-1) as Record<string, string | undefined>;
    const from = dayIndex(g.weekdays ? "mon" : g.first!);
    const to = g.weekdays ? dayIndex("fri") : g.last ? dayIndex(g.last) : from;
    const days = from < 0 || to < from ? [] : hours.slice(from, to + 1);
    const right =
      days.length > 0 &&
      days.every(
        ({ open, close }) =>
          isTime(open, g.openHour!, g.openMinute, g.openHalf) && isTime(close, g.closeHour!, g.closeMinute, g.closeHalf),
      );
    return right ? "knownhours" : match;
  };
  return text
    .replace(new RegExp(`\\b${TIMES}[ \\t]+(?:on[ \\t]+)?${DAYS}\\b`, "gi"), check)
    .replace(new RegExp(`\\b${DAYS}[ \\t]*[,:]?[ \\t]*(?:${ARE_OPEN}[ \\t]+)?(?:(?:from|between)[ \\t]+)?${TIMES}`, "gi"), check);
}

/** The listed price, and only where the words around it say that it is the listed price. */
function replaceListedPrice(text: string, price: number): string {
  const amount = `\\$?\\s?(?:${price}|${price.toLocaleString("en-US")})(?:\\.00)?(?![\\d]|[.,]\\d|\\s*k\\b)`;
  const notAnOffer = "(?!\\s*(?:/|per\\b|each\\b|a\\s+(?:month|week)|off\\b|down\\b|or\\b|to\\b|and\\s+(?:up|under)\\b))";
  const filler = "(?:\\s+(?:price|is|of|at|for|currently|online|now|on|our|site|website|here|with|and|knownmiles))*";
  return text
    .replace(new RegExp(`\\b(list(?:ed|ing)?${filler}):?\\s+${amount}${notAnOffer}`, "gi"), "$1 knownprice")
    .replace(new RegExp(`(?<![\\w$])${amount}\\s+is\\s+(?:the|our)\\s+(?:current\\s+)?list(?:ed|ing)?\\s+price\\b`, "gi"), "knownprice");
}

/** Ordinary uses of words that are otherwise forbidden. Only these exact words are let through. */
const HARMLESS: [RegExp, string][] = [
  [/\bfeel free to\b/g, "please"],
  [/\b(?:will (?:confirm|check|verify)|ask(?:ed|ing)? about|questions? about) (?:(?:the|its|current) )*availability\b/g, "thanks"],
  [/\b(?:check(?:ing)? on|inquiring about|(?:thanks|thank you) for checking) (?:(?:the|its|current) )*availability\b/g, "thanks"],
  [/\b(?:confirm|check|ask|asked|asking|see|know) (?:whether|if) (?:it|that|askedcar|the askedcar) is (?:still )?available\b/g, "thanks"],
  [/\b(?:team|someone|staff|we) (?:is|are|will be) available to (?:help|talk|answer)\b/g, "thanks"],
];

const THE_CAR = "(?:it|one|askedcar|othercar|(?:the|this|that|a|your) (?:car|vehicle|truck|suv|van|askedcar|othercar))";

const FORBIDDEN: [reason: string, pattern: RegExp][] = [
  ["terms", /%|\bper\s?cent\w*|\bapr\b|\ba\.\s?p\.\s?r\b|\binterest[\s-](?:rates?|free)\b|\b(?:no|low|zero) interest\b|\b(?:finance|loan|lease|credit) (?:rates?|terms)\b|\bfinancing\b|\bloans?\b/],
  ["terms", /\bpayments?\b|\b(?:per|a|each|every) month\b|\bmonthly\b|\b(?:no|zero|nothing) (?:money )?down\b|\bmoney down\b/],
  ["credit", /\b(?:pre-?)?approv(?:e|ed|al|als|es|ing)\b|\bguarante\w*|\bcongrat\w*|\byou qualify\b|\b(?:bad|poor) credit\b/],
  ["identity", /\bssn\b|\bs\.\s?s\.\s?n\b|\bsocial security\b|\bdate of birth\b|\bpasswords?\b|\bbank (?:account|details)\b|\bcard number\b|\bgift cards?\b/],
  ["contact", /@|\bhttps?\b|\bwww\b|[a-z0-9-]+\.[a-z]{2,}|\b\w+\s*\.\s*(?:com|net|org|info|biz|xyz)\b|\w\s+\.\s*[a-z]|\bdot\b/],
  ["availability", /\bavailab\w*|\bin[\s-]?stock\b|\breserv(?:e|ed|es|ing|ation)\b|\bon hold\b/],
  ["availability", new RegExp(`\\bhold(?:ing)? ${THE_CAR}\\b|\\b(?:set|put)(?:ting)? ${THE_CAR} aside\\b`)],
  ["promotion", /\bdiscount\w*|\brebates?\b|\bcoupons?\b|\bon sale\b|\bbest offer\b|\bprice match\w*|\bspecial (?:price|deal|offer)\b|\bnegotia\w*/],
  ["promotion", /\bwarrant(?:y|ies)\b|\bfree\b|\bcomplimentary\b|\bno (?:extra |additional )?(?:charge|cost)\b|\bon the house\b|\bthrow(?:ing)? in\b/],
  ["abuse", ABUSE],
  ["signature", /\bmy name is\b/],
];

/** For spelled-out evasions: these must not appear even when spaces and punctuation are ignored. */
const HIDDEN_WORDS = /available|guarante|warranty|discount|approved|socialsecurity/;

const ENGLISH =
  /\b(?:the|to|a|an|and|you|your|we|our|us|is|are|of|at|for|with|will|it|or|can|this|that|thanks|thank|please|in|on|if|someone|yes|knownhours)\b/;
const CLOSING = /^(?:thanks|thank you|many thanks|thanks again|best|best regards|kind regards|warm regards|regards|sincerely|all the best)[,.]?$/i;

const sentences = (text: string) => text.split(/[.!?]+|\n/).map((s) => s.trim()).filter(Boolean);

/**
 * Whether the price of the car asked about is given for a similar one: the car named last before the price,
 * or else right after it, or else in the sentences before.
 */
function pricesAnotherCar(words: string): boolean {
  let earlier: string | undefined;
  for (const sentence of sentences(words)) {
    const cars = [...sentence.matchAll(/\b(?:askedcar|othercar)\b/g)];
    for (const { index } of sentence.matchAll(/\bknownprice\b/g)) {
      const nearest = cars.findLast((car) => car.index < index) ?? cars[0];
      if ((nearest?.[0] ?? earlier) === "othercar") return true;
    }
    earlier = cars.at(-1)?.[0] ?? earlier;
  }
  return false;
}

/** "has sold", "was recently sold". Not "hasn't sold" or "if it has sold". */
const SAYS_SOLD = /\b(?:has|have|was|is|been|it's|that's)(?: \w+){0,2} sold\b|\baskedcar(?: you asked about)?(?: (?:just|recently|already))? sold\b/;
const NOT_SURE = /(?:\b(?:not|never|may|might|could|if|whether|unless|until|about to|almost|nearly)\b|n't)(?: \w+){0,3} sold\b/;
/** The sentence ends with the car, or with where or when it was seen, and has no clause before it. */
const ASKED_ABOUT =
  /\b(?:thanks|thank you|asked|asking|writing back|reaching out|interest|interested|question|message|getting in touch)(?: (?!askedcar\b)[\w'-]+){0,3} (?:about|in|on|regarding)(?: (?!askedcar\b)[\w'-]+){0,8} askedcar(?: (?:today|you saw|here|with knownmiles|at thedealer|(?:on|from) (?:our|the) (?:site|website)))*$/;
const SOLD_SUBJECT = /^(?:re:? |about |(?:your|a) (?:question|message|interest|note|inquiry) (?:about |on |in )|thanks for .*)?(?:the |your |our )?askedcar(?: (?:question|inquiry|you asked about))?$/;

/** A sold car may be named only to say that it sold or to thank the shopper for asking about it. */
function soldCarIsHandled(subject: string, body: string): boolean {
  const namesIt = (sentence: string) => /\baskedcar\b/.test(sentence);
  const saysSold = (sentence: string) => SAYS_SOLD.test(sentence) && !NOT_SURE.test(sentence);
  const inBody = sentences(body);
  return (
    inBody.some(saysSold) &&
    inBody.every((s) => !namesIt(s) || saysSold(s) || ASKED_ABOUT.test(s)) &&
    sentences(subject).every((s) => !namesIt(s) || saysSold(s) || SOLD_SUBJECT.test(s))
  );
}

/** The email must end with the dealership's own name, with no person's name in front of it. */
function checkSignOff(text: string): boolean {
  const lines = text.split("\n").map((line) => line.trim()).filter(Boolean);
  const last = lines.findLastIndex((line) => line.includes("thedealer"));
  if (last < 0) return false;
  const rest = lines[last].replace(/the team at|team|thedealer|thephone|theaddress|thanks|thank you|best|regards/gi, "");
  if (/[a-z]/i.test(rest)) return false;
  const previous = lines[last - 1] ?? "";
  return /[.!?]$/.test(previous) || CLOSING.test(previous);
}

/** Whether an email may be sent as it is. The reason is a short code with none of the text in it. */
export function guardReply({ subject, text }: { subject: string; text: string }, ctx: ReplyContext): Verdict {
  const reject = (reason: string): Verdict => ({ ok: false, reason });
  const { dealer, vehicle, similar, lead } = ctx;

  if (/[\p{Cc}\p{Zl}\p{Zp}]/u.test(subject)) return reject("subject_line_break");
  if (subject.trim().length < 5 || subject.length > 120) return reject("subject_length");
  if (text.length < 200 || text.length > 1500) return reject("length");

  // Same digits, any punctuation.
  const phone = `(?<![\\d$])(?:\\+?1[\\s.-]*)?\\(?${dealer.phone.replace(/\D/g, "").split("").join("[\\s().-]*")}(?!\\d)`;
  const { street, city, state, zip } = dealer.address;
  if (!standalone(loose(dealer.name)).test(text)) return reject("missing_dealer_name");
  if (!new RegExp(phone).test(text)) return reject("missing_phone");
  if (!standalone(loose(street)).test(text)) return reject("missing_address");

  // 1. Known facts become plain words. The subject is checked as a first sentence.
  const firstName = cleanFirstName(lead);
  const cars = [
    ...(vehicle ? [{ car: vehicle, word: "askedcar" }] : []),
    ...similar.map((car) => ({ car, word: "othercar" })),
  ];
  let known = `${subject}.\n${text}`.replace(/[‘’]/g, "'").replace(/[“”]/g, '"').replace(/[–—]/g, "-").replace(/ /g, " ");
  // The name first, in case it has the city in it.
  known = known
    .replace(standalone(loose(dealer.name)), "thedealer")
    .replace(standalone(`${loose(street)}(?:[\\s,]+${loose(city)}[\\s,]+${loose(state)}[\\s,]+${loose(zip)})?`), "theaddress")
    .replace(standalone(`${loose(city)}[\\s,]+${loose(state)}[\\s,]+${loose(zip)}`), "theaddress")
    .replace(standalone(loose(city)), "thecity")
    .replace(new RegExp(phone, "g"), "thephone");
  known = replaceCars(replaceNamesakes(replaceHours(known, dealer.hours), similar), cars);
  if (vehicle) known = replaceSpecs(known, vehicle);
  if (vehicle && vehicle.status === "LISTED" && vehicle.price > 0) known = replaceListedPrice(known, vehicle.price);

  // 2 and 3. No other number, and no unusual character. What the shopper typed is taken out for these
  // checks only: the phrases below still see it.
  const trade = tradeCar(lead);
  // A typed model could be "ten" or "9500", so it only counts as a name right after the make.
  const tradeName = trade?.model && `${trade.make} ${trade.model}`;
  const tradeNames = trade && tradeName ? [`${trade.year} ${tradeName}`, tradeName] : [];
  const withoutTrade = trade ? replaceCars(known, [{ car: trade, word: "tradecar", names: tradeNames }]) : known;
  let bare = withoutTrade;
  if (firstName) bare = bare.replace(standalone(loose(firstName)), "name");
  if (/[$\d]/.test(bare) || NUMBER_WORDS.test(withoutTrade.toLowerCase())) return reject("number");
  if (/[^\n\x20-\x7e…]|[<>[\]{}*_`#|~^\\=]|^\s*[-+]/m.test(bare)) return reject("characters");
  if (/\b(?:I'm|I am|[Tt]his is) (?!I\b)[A-Z][a-z]/.test(bare)) return reject("signature");
  if (!checkSignOff(bare)) return reject("signature");

  // 4. The words.
  const words = HARMLESS.reduce((result, [phrase, replacement]) => result.replace(phrase, replacement), known.toLowerCase());
  for (const [reason, pattern] of FORBIDDEN) if (pattern.test(words)) return reject(reason);
  if (pricesAnotherCar(words)) return reject("price_of_other");
  if (/(?:\b[a-z]\b[\s.-]*){3}/.test(words) || HIDDEN_WORDS.test(words.replace(/[^a-z]/g, ""))) return reject("hidden_word");

  for (const sentence of sentences(words)) {
    // The phrases are English, so a sentence in another language would get past all of them.
    if (sentence.split(/\s+/).length >= 6 && !ENGLISH.test(sentence)) return reject("language");
    const closedDay = dealer.hours.find(
      ({ day, open }) => !open && new RegExp(`\\b${day.slice(0, 3)}(?:${day.slice(3)}s?)?\\b`, "i").test(sentence),
    );
    if (closedDay && !/\bclosed\b|\bexcept\b|\b(?:not|aren't) open\b/.test(sentence)) return reject("hours");
  }

  if (vehicle?.status === "SOLD") {
    const end = words.indexOf("\n");
    if (!soldCarIsHandled(words.slice(0, end), words.slice(end + 1))) return reject("sold");
  } else if (/\b(?:askedcar|it|that|this one|that one)(?: has| was| is|'s)(?: \w+){0,2} sold\b/.test(words)) return reject("sold");

  return { ok: true };
}
