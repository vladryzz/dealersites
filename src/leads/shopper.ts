// Finds identity numbers and dates of birth that somebody typed into a message, so that it can be stored without them.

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
