// What DealerCenter's cells hold is text for a web page or a person, not for us.

/** The names of the characters 160 to 255, in their order. */
const LATIN = (
  "nbsp iexcl cent pound curren yen brvbar sect uml copy ordf laquo not shy reg macr deg plusmn sup2 sup3 acute micro para middot cedil sup1 " +
  "ordm raquo frac14 frac12 frac34 iquest Agrave Aacute Acirc Atilde Auml Aring AElig Ccedil Egrave Eacute Ecirc Euml Igrave Iacute Icirc " +
  "Iuml ETH Ntilde Ograve Oacute Ocirc Otilde Ouml times Oslash Ugrave Uacute Ucirc Uuml Yacute THORN szlig agrave aacute acirc atilde auml " +
  "aring aelig ccedil egrave eacute ecirc euml igrave iacute icirc iuml eth ntilde ograve oacute ocirc otilde ouml divide oslash ugrave " +
  "uacute ucirc uuml yacute thorn yuml"
).split(" ");
const ENTITIES = new Map([
  ...LATIN.map((name, i) => [name, String.fromCodePoint(160 + i)] as const),
  ...Object.entries({
    amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ", shy: "", ensp: " ", emsp: " ", thinsp: " ",
    rsquo: "’", lsquo: "‘", sbquo: "‚", rdquo: "”", ldquo: "“", bdquo: "„", ndash: "–", mdash: "—", minus: "−",
    hellip: "…", bull: "•", trade: "™", euro: "€", prime: "′", Prime: "″",
  }),
]);

function decode(text: string): string {
  return text.replace(/&(?:#(\d{1,7})|#x([\da-f]{1,6})|([a-z]+\d*));/gi, (all, decimal, hex, name) => {
    // "&Eacute;" isn't "&eacute;", but some write "&AMP;".
    if (name) return ENTITIES.get(name) ?? ENTITIES.get(name.toLowerCase()) ?? all;
    const code = decimal ? Number(decimal) : parseInt(hex, 16);
    return code > 0 && code <= 0x10ffff && !(code >= 0xd800 && code <= 0xdfff) ? String.fromCodePoint(code) : "";
  });
}

const TAGS = /<\/?(?:a|b|big|br|center|div|em|font|h[1-6]|hr|i|img|li|ol|p|s|small|span|strong|sub|sup|table|tbody|td|th|thead|tr|u|ul)(?:\s[^<>]*)?\/?>/gi;
const BLOCKS = /<(?:br|\/p|\/div|\/li|\/tr|\/h[1-6]|hr|\/section|\/article|\/table|\/ul|\/ol|\/d[dlt]|\/blockquote|\/pre)(?:\s[^<>]*)?\/?>/gi;
/** Whatever else looks like a tag: one word, or with something like name="value" in it. */
const OTHER_TAGS = /<\/?[a-z][\w:-]*(?:\s[^<>=]*=[^<>]*|\s*\/?)>/gi;
/** Comments and what Word leaves behind, also if the text was cut off in the middle. */
const COMMENTS = /<!--[\s\S]*?(?:-->|$)|<[!?][^<>]*>/g;
const CUT_OFF_TAG = /<[a-z][\w:-]*\s[^<>=]*=[^<>]*$/i;
/** No description is this long. Cleaning takes longer the longer a text is. */
const MAX_TEXT = 20_000;
/** Nor any number. */
const MAX_NUMBER_TEXT = 40;

const withoutTags = (text: string): string =>
  text
    .replace(/<(script|style)\b[\s\S]*?(?:<\/\1\s*>|$)/gi, "")
    .replace(COMMENTS, "")
    .replace(BLOCKS, "\n")
    .replace(TAGS, "")
    .replace(OTHER_TAGS, "")
    .replace(CUT_OFF_TAG, "");

/** "<b>One&nbsp;owner</b><br>Clean" -> "One owner\nClean". A "<" that starts no tag stays. Null if nothing is left. */
export function plainText(value: string | undefined): string | null {
  // The tags themselves can be written as codes too.
  const text = withoutTags(decode(withoutTags(decode((value ?? "").slice(0, MAX_TEXT)))))
    .replace(/\r\n?/g, "\n")
    // The database refuses the first of these, and none can be seen.
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, "")
    .replace(/[ \t ]+/g, " ")
    .replace(/ ?\n ?/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
  return text || null;
}

/** The same on one line. */
export const plainLine = (value: string | undefined): string | null => plainText(value)?.replace(/\s+/g, " ") ?? null;

/** The database can't hold a larger one, and refuses the whole import for it. */
const MAX_NUMBER = 2_147_483_647;
/** Less is no price of a car, but a rest of one or "$1" for "ask us". */
const MIN_PRICE = 100;

/**
 * "$12,500.60" -> 12501, "42,100 mi" -> 42100, "$18500 USD" -> 18500. Anything else is 0, which means unknown:
 * also "18.500", which is 18,500 in some countries and 18 dollars in others, "9,500 800", which is two numbers, and a
 * price under $100.
 */
export function wholeNumber(value: string | undefined, unit: "dollars" | "miles"): number {
  const text = (value ?? "").trim();
  if (text.length > MAX_NUMBER_TEXT) return 0;
  const bare = unit === "miles" ? text.replace(/\s*(?:mi\.?|miles?)$/i, "") : text.replace(/^(?:US\s?\$|USD\s*\$?|\$)\s*/i, "").replace(/\s*(?:USD|dollars|\$)$/i, "");
  const [, whole, decimals] = /^(\d{1,3}(?:(?:,\d{3})+|(?: \d{3})+)|\d+)(?:\.(\d*))?$/.exec(bare) ?? [];
  if (!whole || (decimals?.length === 3 && whole.length <= 3)) return 0;
  const number = Math.round(Number(`${whole.replace(/\D/g, "")}.${decimals || 0}`));
  return number > MAX_NUMBER || (unit === "dollars" && number < MIN_PRICE) ? 0 : number;
}
