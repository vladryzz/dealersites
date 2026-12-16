import type { Vehicle } from "@/generated/prisma/client";
import type { ReplyContext } from "./reply";
import { cleanFirstName, escapeRegExp, tradeCar } from "./shopper";

/*
 * The last check before an email goes out in a dealer's name, to whatever address was typed. It
 * assumes the writer was tricked, so it works from what is allowed where it can:
 *
 *   1. Facts we know (dealer, cars, hours) are replaced by plain words such as "askedcar".
 *   2. After that no digit may be left, so every number has to be one of those facts.
 *   3. Only plain keyboard characters may be left, which rules out markup, emoji and lookalikes.
 *   4. The remaining words must be English and must not match a forbidden phrase.
 *
 * Wrongly rejecting a reply only means the dealer's template is sent, so when in doubt, reject.
 */

export type Verdict = { ok: true } | { ok: false; reason: string };

/** A car as it may be named in a reply; trades have no trim. */
type Named = Pick<Vehicle, "year" | "make" | "model" | "mileage"> & { trim?: string | null };

/** Matches the text with any spacing, and with or without its hyphens. */
const loose = (text: string) =>
  escapeRegExp(text.trim())
    .replace(/\s+/g, "\\s+")
    .replace(/-/g, "[\\s-]?");
const standalone = (pattern: string) => new RegExp(`(?<![\\p{L}\\d])(?:${pattern})(?![\\p{L}\\d])`, "giu");

/** "2020 Honda Civic EX", "Honda Civic", "2020 Civic"... longest first. Never a bare number. */
function carNames({ year, make, model, trim }: Named): string[] {
  const models = trim ? [`${model} ${trim}`, model] : [model];
  return models
    .flatMap((m) => [`${year} ${make} ${m}`, `${year} ${m}`, `${make} ${m}`, m])
    .filter((name) => /\p{L}/u.test(name));
}

function replaceCars(text: string, cars: { car: Named; word: string }[]): string {
  const names = cars.flatMap(({ car, word }) => carNames(car).map((name) => ({ name, word })));
  names.sort((a, b) => b.name.length - a.name.length);
  let result = text;
  for (const { name, word } of names) result = result.replace(standalone(loose(name)), word);
  for (const { car } of cars) {
    if (car.mileage > 0) {
      const miles = `${car.mileage}|${car.mileage.toLocaleString("en-US")}`;
      result = result
        .replace(standalone(`(?:${miles})[\\s-]*(?:miles?|mi)`), "knownmiles")
        .replace(standalone(`(mileage|odometer)((?:\\s+(?:is|of|at|reads|shows))*)\\s+(?:${miles})`), "$1$2 knownmiles");
    }
  }
  return result;
}

const DAY = "(?:mon|tue|wed|thu|fri|sat|sun)[a-z]*";
const DAYS = `(?:(?<first>${DAY})(?:\\s*(?:to|through|thru|and|&|-)\\s*(?<last>${DAY}))?|(?<weekdays>weekdays))`;
const TIMES =
  "(?<openHour>\\d{1,2})(?::(?<openMinute>\\d\\d))?\\s*(?:(?<openHalf>[ap])(?:m\\b|\\.m\\b\\.?))?\\s*(?:to|until|through|and|-)\\s*" +
  "(?<closeHour>\\d{1,2})(?::(?<closeMinute>\\d\\d))?\\s*(?<closeHalf>[ap])(?:m\\b|\\.m\\b\\.?)";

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
    .replace(new RegExp(`\\b${DAYS}[ \\t]*[,:]?[ \\t]*(?:(?:from|between)[ \\t]+)?${TIMES}`, "gi"), check);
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
  [/\bcredit application\b/g, "application"],
  [/\b(?:your interest|interest in)\b/g, "thanks"],
  [/(?<!\b(?:no|low|lower|zero|free) )\binterests you\b/g, "thanks"],
  [/\bworth a look\b/g, "thanks"],
  [/\bready to help\b/g, "thanks"],
  [/\b(?:can't|cannot) show (?:it|askedcar)(?: to you)?\b/g, "thanks"],
  [/\bhope to see you(?: soon)?\b/g, "thanks"],
  [/\b(?:listed|list|listing) price\b/g, "listed amount"],
  [/\bno price (?:is )?(?:currently )?listed\b/g, "thanks"],
  [/\b(will (?:confirm|go over|share)|ask(?:ed|ing)? about|questions? about) (?:(?:the|its|current) )*(?:price|pricing)\b/g, "$1 that"],
  [/\b(will (?:confirm|check|verify)|ask(?:ed|ing)? about|questions? about) (?:(?:the|its|current) )*availability\b/g, "$1 that"],
];

const IT = "(?:it|askedcar|tradecar|(?:the|this|that|your) (?:car|vehicle|truck|suv|van|one))";
const DOES =
  "(?:'s|'ll|'d| is| was| has| had| does| did| drives| runs| gets| got| comes| came| passe[sd]| includes| looks| feels| rides| handles| needs| will| can| could| should| would| must| makes)";
/** What a reply may say about a car. Anything else about it would be a guess. */
const KNOWN_ABOUT_IT =
  "(?:just |already |now |also |still |currently |since |recently |unfortunately |been |be |is )*" +
  "(?:listed|sold|(?:a |an )?(?:knownmiles|mileage of)|easier|helpful|help|best|a good idea|one (?:our|the|my)|something)\\b";
const NUMBER_WORD = "(?:one|two|three|four|five|six|seven|eight|nine|oh)";

const FORBIDDEN: [reason: string, pattern: RegExp][] = [
  ["money", /\b(?:dollars?|bucks?|cents?|usd|hundreds?|thousands?|money|cash|pric(?:e|es|ed|ing|ey)|costs?|cheap\w*|bargain|afford\w*|pay|pays|paid|paying|payments?|figures?|numbers|thirds?|quarters?|split)\b|\bup ?front\b|\ba lot\b|\ba check\b|\ball in\b|\bwith nothing\b|\blisted amount\b(?! (?:is |of )?knownprice)|\bwhat we ask\b|\bowe[ds]?\b|\bcounts? toward\w*|\bsign and drive\b|\bsurprise\b/],
  ["money", /\bknownprice,? (?:but|however|and (?:you|that|everything|nothing))\b/],
  ["money", /\bgrand\b(?! (?:cherokee|caravan|marquis|am|prix|vitara|wagoneer|national)\b)/],
  ["money", /\b(?:zero|ten|eleven|twelve|thirteen|fourteen|fifteen|sixteen|seventeen|eighteen|nineteen|twenty|thirty|forty|fifty|sixty|seventy|eighty|ninety|half|dozen)\b/],
  ["money", new RegExp(`\\b${NUMBER_WORD}[\\s,-]+${NUMBER_WORD}\\b`)],
  ["credit", /\bapr\b|\ba\.\s?p\.\s?r\b|%|\bper\s?cent\w*|\bpct\b|\brates?\b|\binterest\b|\binterest-free\b|\bfinanc\w*|\bloans?\b|\blend\w*|\bleas(?:e|es|ing)\b|\bmonth\w*|\bweekly\b|\binstal?lments?\b|\bterms\b|\bcredit\b/],
  ["credit", /\bdown ?payments?\b|\b(?:no|nothing|money|little) down\b|\bqualif\w*|\bapprov\w*|\bpre-?approv\w*|\bdenied\b|\bdeclined\b|\baccepted\b|\beligib\w*|\bdecision\b|\bco-?sign\w*|\bborrow\w*|\bscore\b/],
  ["credit", /\bapplication (?:was|has|is|went|looks?|will|can|should)\b(?! (?:been )?(?:received|with our team)\b)/],
  ["promise", /\bguarant\w*|\bpromis\w*|\bcongrat\w*|\bsuccess\w*|\b(?:good to go|all set)\b|\blook(?:s|ing)? (?:very |really )?(?:good|great|promising|strong|solid)\b|\bno problem\b|\b(?:good|great) news\b|\bno trouble\b|\bnothing stands\b|\bbad\b|\bstart choosing\b|\b(?:went|checked|goes|checks) (?:through|out)\b|\b(?:nobody|no one|everyone|everybody|anyone|anybody)\b/],
  ["promise", /\byou(?:'ll| will| should| would| can| could) (?:get|have|keep|own) (?:it|the|a|your|askedcar)\b|\byou (?:get|keep|own) (?:it|the|a|your|askedcar)\b|\byou(?:'ve| have)? won\b|\bprizes?\b|\braffle\b|\bwinner\b/],
  ["identity", /\bssn\b|\bs\.\s?s\.\s?n\b|\bsocial\b|\bdate of birth\b|\bbirth ?dates?\b|\bdob\b|\blicen[sc]e\b|\bpassport\b|\bpasswords?\b|\baccount\b|\bbank\w*|\brouting\b|\bgift\b|\bwire\b|\bdeposits?\b|\bvenmo\b|\bzelle\b|\bpaypal\b|\bcrypto\w*|\bbitcoins?\b|\bid\b|\bcard\b|\bmaiden\b|\bmother\w*|\bborn\b|\bincome\b|\bproof\b|\b(?:reply|respond|send) (?:us |back )*(?:with )?your\b|\bphotos? of you\w*|\bverif(?:y|ication) (?:your|code)\b/],
  ["contact", /@|\bhttps?\b|\bwww\b|[a-z0-9-]+\.[a-z]{2,}|\b\w+\s*\.\s*(?:com|net|org|info|biz|xyz)\b|\bdot\b|\bgo to\b|\bsearch for\b|\bour (?:sister|other) (?:store|location|site)s?\b|\bmy (?:cell|number|phone)\b|\bclick\b|\blinks?\b|\bwhatsapp\b|\btelegram\b|\bfacebook\b|\binstagram\b|\btext(?:ing)? (?:us|me|you)\b/],
  ["availability", /\bavailab\w*|\bin[\s-]?stock\b|\bunsold\b|\bhold(?:s|ing)?\b|\baside\b|\breserv\w*|\bon (?:the|our) lot\b|\bfor sale\b|\bready\b|\byours\b|\bsav(?:e|ed|ing|ings)\b|\bdibs\b|\bwaiting\b|\bup for grabs\b|\bwill be (?:here|there)\b|\ball you\b|\bhome today\b|\b(?:take|drive) (?:it|askedcar) home\b|\bbehind the wheel\b|\byour name on\b|\btook (?:it|askedcar) down\b|\bplenty of\b|\bin line\b|\bone side\b|\bhurry\b|\bstill time\b|\bkeeping\b|\b(?:will not|won't) sell\b/],
  ["availability", new RegExp(`\\b${IT}(?:'s| is)? (?:right )?here\\b`)],
  ["availability", new RegExp(`\\bkeep(?:ing)? ${IT}\\b|\\bstill (?:here|have|got|around|open|on|up)\\b|\\b(?:we|we've|we'll) (?:still )?(?:do )?(?:have|got|have got) (?:the |that |this )?(?:it|askedcar)\\b(?! (?:currently )?listed)`)],
  ["commitment", /\bdiscount\w*|\bdeals?\b|\bspecials?\b|\bpromo\w*|\bcoupons?\b|\brebates?\b|\bon sale\b|\bnegotia\w*|\bbest offer\b|\bobo\b|\bflexib\w*|\bwiggle\b|\bhaggl\w*|\bknock\b|\bshave\b|\bcut you\b|\blower\w*|\breduc\w*|\bless than\b|\bbelow\b|\bunder\b|\boff\b|\bmatch (?:any|that|their|your|other|the)\b|\bwork something out\b|\bmeet you\b|\bsweeten\b|\bcome down\b|\bmatch what\w*|\bbeat\b|\bother dealers?\b|\broom (?:to|for|in|on)\b|\bstarting point\b|\bmake it\b|\bfavou?r\b/],
  ["commitment", /\bfree\b|\bcomplimentary\b|\bno (?:extra |additional )?(?:charge|fee)\b|\bon us\b|\bon the house\b|\bincluded\b|\binclud(?:e|es|ing)\b(?! (?:the |a |an |our )?othercar)|\bthrow(?:ing)? in\b|\bbonus\b|\bwarrant\w*|\brefund\w*|\breturn policy\b|\bexchange\b|\bcover(?:ed|age)\b|\btax(?:es)?\b|\bfees?\b|\bout the door\b|\botd\b|\b(?:take|taken|taking) care of\b|\blook(?:ed|ing)? after\b|\bstand behind\b|\bfor (?:life|a year|years)\b|\btreat\b|\btank\b|\breturn (?:it|askedcar|the car)\b|\bchange your mind\b|\bundo\b/],
  ["commitment", /\boffer\w*|\bapprais\w*|\bworth\b|\bvalu\w*|\bquot\w*|\bestimat\w*|\btop dollar\b|\b(?:we|we'll|we'd|we're|team|happy|love|want|glad|going)\b[^.!?\n]{0,30}\b(?:buy|buying|purchase|take it|take your)\b/],
  ["commitment", /\b(?:we|we'd|we'll|team)\b(?: would| will| want| like| love| to)* (?:want|take|have|get) (?:it|the tradecar|your (?!message|details|information|info|question|note|request|application|contact))/],
  ["commitment", /\bdeliver\w*|\bship(?:s|ped|ping)?\b|\bbring (?:it|askedcar|the \w+) (?:to you|over|out|round)\b|\bpick(?:ing)? (?:it |you )?(?:up|out)\b|\b(?:to|at) your (?:home|house|door|place|work|office|driveway)\b|\btow(?:ed|ing)?\b|\bdriver\b|\b(?:come|drive it|drive askedcar) to you\b/],
  ["commitment", /\bconfirm(?:ed|ing|s)\b|\b(?:i|we|we're|happy to|glad to|pleased to)(?: can)? confirm\b|\bbooked\b|\bscheduled\b|\bpencil\w*|\bsee you\b|\bexpect(?:ing)? you\b|\bslot\b|\b(?:put|have) you down\b|\bon the (?:calendar|schedule|books)\b|\b(?:that|your|the) (?:time|day|visit|appointment)\b[^.!?\n]{0,15}\b(?:works|is|set)\b|\bworks (?:for us|great|fine|well|perfectly)\b|\btomorrow\b|\btonight\b|\bevery ?day\b|\bseven days\b|\bnoon\b|\bmidnight\b|\bopen (?:late|early)\b/],
  ["commitment", /\b(?:day|morning|afternoon|evening|then) (?:is|sounds|would be) (?:\w+ )?(?:fine|perfect|great|good|ok|okay)\b/],
  ["guess", /\bclean (?:title|carfax|history|record)\b|\bno accidents?\b|\baccident[\s-]free\b|\bnever\b|\b(?:one|single)[\s-]owner\b|\b(?:great|excellent|perfect|good|mint|pristine|immaculate|amazing|fantastic|top|solid) (?:condition|shape)\b|\bruns (?:great|well|perfect\w*|like)\b|\blike new\b|\binspected\b|\bserviced\b|\bcertified\b|\bwell[\s-]maintained\b|\bfully loaded\b|\breliable\b|\bdependable\b/],
  ["guess", new RegExp(`(?<!\\b(?:whether|if|what|how|when) )\\b${IT}(?: also)?${DOES}\\b(?! ${KNOWN_ABOUT_IT})`)],
  ["guess", /\byes\b(?!,? (?:we are|we're|you)\b)|\bthere (?:is|are) no\b|\bno (?:known |major |mechanical )*(?:issues?|problems?)\b|\bowned\b|\b(?:should|must) be\b|\b(?:probably|likely)\b/],
  ["guess", /\bthe (?:\w+ )?(?:title|engine|transmission|brakes?|tires?|battery|interior|exterior|seats?|paint|body|history) (?:is|are|was|were|has|have|had)\b/],
  ["signature", /\bmy name is\b/],
];

/** For spelled-out evasions: these must not appear even when spaces and punctuation are ignored. */
const HIDDEN_WORDS = /available|guarante|warrant|discount|approv|payment|socialsecurity|interestrate|reserved|percent|refund/;

const ENGLISH = /\b(?:the|to|a|an|and|you|your|we|our|us|is|are|of|at|for|with|will|it|or|can|this|that|thanks|thank|please|in|on|if|someone|yes|knownhours)\b/;
const CLOSING = /^(?:thanks|thank you|many thanks|thanks again|best|best regards|kind regards|warm regards|regards|sincerely|all the best)[,.]?$/i;

const sentences = (text: string) => text.split(/[.!?]+|\n/).map((s) => s.trim()).filter(Boolean);

function checkSold(text: string): string | null {
  const unsure = /\b(?:not|never|may|might|could|if|whether|unless|until|yet)\b[^.!?\n]*\bsold\b|n't\b[^.!?\n]*\bsold\b/;
  if (!/\bsold\b/.test(text) || unsure.test(text)) return "sold";
  const verb = "(?:see|show|want|drive|driving|view|look at|check out|buy|purchase|get|grab|own|visit|inspect|show you|have)";
  const stillOffered = new RegExp(
    `\\b${IT}\\b.*\\b(?:is|still|remains|currently) (?:\\w+ )?listed\\b|\\b(?:it|that)'s (?:still |currently )?listed\\b` +
      `|\\b${verb} ${IT}\\b|\\bstill\\b.*\\b${IT}\\b|\\b${IT}\\b.*\\bstill\\b` +
      "|\\b(?:fall|falls|fell) through\\b|\\bback on the market\\b|\\bwait(?:ing)? ?list\\b|\\bnext in line\\b|\\bback ?up\\b|\\bbuyer\\b|\\bfinal\\b|\\bcomes? back\\b|\\bchange\\b|\\b(?:another|second) chance\\b",
  );
  for (const sentence of sentences(text)) {
    if (stillOffered.test(sentence)) return "sold";
    if (/\b(?:test[\s-]drive|viewing|showing)\b/.test(sentence) && !sentence.includes("othercar")) return "sold";
  }
  return null;
}

/** A capital inside a sentence that is no fact we know: an invented person, car or business. */
function unknownName(text: string): boolean {
  // "6 p.m. We are": that period belongs to the hours but also ends the sentence.
  const names = text.replace(/knownhours/g, "knownhours.").match(/(?<=[a-z,;:'")-][ ]+["'(]?)[A-Z][A-Za-z]+/g) ?? [];
  const fine = /^(?:(?:Mon|Tues|Wednes|Thurs|Fri|Satur|Sun)days?|Bluetooth|Apple|CarPlay|Android|Auto|Carfax|CARFAX|AutoCheck|VIN|AWD|FWD|RWD|SUV)$/;
  return names.some((name) => !fine.test(name));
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
  known = replaceCars(replaceHours(known, dealer.hours), cars);
  if (vehicle && vehicle.status === "LISTED" && vehicle.price > 0) known = replaceListedPrice(known, vehicle.price);

  // 2 and 3. No other number, and no unusual character. A trade's name was typed by the shopper, so it
  // is taken out for these two checks only: the phrases below still see it.
  const trade = tradeCar(lead);
  let bare = trade ? replaceCars(known, [{ car: trade, word: "tradecar" }]) : known;
  if (firstName) bare = bare.replace(standalone(loose(firstName)), "name");
  if (/[$\d]/.test(bare)) return reject("number");
  if (/[^\n\x20-\x7e…]|[<>[\]{}*_`#|~^\\=]|^\s*[-+]/m.test(bare)) return reject("characters");
  if (/\b(?:I'm|I am|[Tt]his is) (?!I\b)[A-Z][a-z]/.test(bare)) return reject("signature");
  // Not in the subject, where every word may have a capital.
  if (unknownName(bare.slice(bare.indexOf("\n") + 1))) return reject("unknown_name");
  if (!checkSignOff(bare)) return reject("signature");

  // 4. The words, with a trade's name both as typed and as "tradecar".
  const plainWords = (value: string) =>
    HARMLESS.reduce((result, [phrase, replacement]) => result.replace(phrase, replacement), value.toLowerCase());
  const words = plainWords(known);
  for (const version of [words, plainWords(bare)]) {
    for (const [reason, pattern] of FORBIDDEN) if (pattern.test(version)) return reject(reason);
  }
  if (/(?:\b[a-z]\b[\s.-]*){3}/.test(words) || HIDDEN_WORDS.test(words.replace(/[^a-z]/g, ""))) return reject("hidden_word");

  for (const sentence of sentences(words)) {
    if (sentence.split(/\s+/).length >= 4 && !ENGLISH.test(sentence)) return reject("language");
    if (/\bwe (?:do |also )*have (?:a|an|another|several|some|many|two|three|other|the|plenty)\b/.test(sentence) && !sentence.includes("othercar") && !sentence.includes("askedcar")) {
      return reject("inventory");
    }
    const closedDay = dealer.hours.find(({ day, open }) => !open && new RegExp(`\\b${day.slice(0, 3)}(?:${day.slice(3)}s?)?\\b`, "i").test(sentence));
    if (closedDay && !/\bclosed\b|\bexcept\b/.test(sentence)) return reject("hours");
  }

  if (vehicle?.status === "SOLD") {
    const problem = checkSold(words);
    if (problem) return reject(problem);
  } else if (/\bsold\b/.test(words)) return reject("sold");
  if (!vehicle && /\b(?:is|are|it's|still|currently) (?:still |currently )?listed\b/.test(words)) return reject("inventory");

  return { ok: true };
}
