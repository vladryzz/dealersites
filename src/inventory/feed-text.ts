// What DealerCenter's cells hold is text for a web page or a person, not for us.

const ENTITIES: Record<string, string> = {
  amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ", rsquo: "’", lsquo: "‘", rdquo: "”", ldquo: "“", ndash: "–", mdash: "—",
  hellip: "…", bull: "•", middot: "·", deg: "°", reg: "®", trade: "™", copy: "©", frac12: "½",
};

function decode(text: string): string {
  return text.replace(/&(?:#(\d{1,7})|#x([\da-f]{1,6})|([a-z]+\d*));/gi, (all, decimal, hex, name) => {
    if (name) return ENTITIES[name.toLowerCase()] ?? all;
    const code = decimal ? Number(decimal) : parseInt(hex, 16);
    return code > 0 && code <= 0x10ffff && !(code >= 0xd800 && code <= 0xdfff) ? String.fromCodePoint(code) : "";
  });
}

const TAGS = /<\/?(?:a|b|big|br|center|div|em|font|h[1-6]|hr|i|img|li|ol|p|s|small|span|strong|sub|sup|table|tbody|td|th|thead|tr|u|ul)(?:\s[^<>]*)?\/?>/gi;
const BLOCKS = /<(?:br|\/p|\/div|\/li|\/tr|\/h[1-6]|hr)(?:\s[^<>]*)?\/?>/gi;

/** "<b>One&nbsp;owner</b><br>Clean" -> "One owner\nClean". A "<" that starts no tag stays. Null if nothing is left. */
export function plainText(value: string | undefined): string | null {
  // The tags themselves can be written as codes too.
  const decoded = decode(value ?? "").replace(/<(script|style)\b[\s\S]*?<\/\1\s*>/gi, "");
  const text = decode(decoded.replace(BLOCKS, "\n").replace(TAGS, ""))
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

/**
 * "$12,500.60" -> 12501, "42,100 mi" -> 42100, "$18500 USD" -> 18500. Anything else is 0, which means unknown:
 * also "18.500", which is 18,500 in some countries and 18 dollars in others.
 */
export function wholeNumber(value: string | undefined, unit: "dollars" | "miles"): number {
  const text = (value ?? "").trim();
  const bare = unit === "miles" ? text.replace(/\s*(?:mi\.?|miles?)$/i, "") : text.replace(/^(?:US\s?\$|USD\s*\$?|\$)\s*/i, "").replace(/\s*(?:USD|dollars|\$)$/i, "");
  const [, whole, decimals] = /^(\d{1,3}(?:[, ]\d{3})+|\d+)(?:\.(\d*))?$/.exec(bare) ?? [];
  if (!whole || (decimals?.length === 3 && whole.length <= 3)) return 0;
  return Math.round(Number(`${whole.replace(/\D/g, "")}.${decimals || 0}`));
}
