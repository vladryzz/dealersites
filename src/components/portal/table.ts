// One table for every width. Below `lg` each row is a block of its own that fits a phone, and the cells
// say what they are, because the column headings are hidden there.

/** Wider than the text above by the padding of its outer cells, so that a hovered row has room around its text. */
export const TABLE = "text-left max-lg:block max-lg:w-full lg:-mx-3 lg:w-[calc(100%+1.5rem)]";
export const HEAD = "text-sm text-ink-2 max-lg:sr-only";
export const HEAD_CELL = "border-b border-line py-3 pr-6 font-medium first:pl-3 last:pr-3";
export const BODY = "max-lg:block";
export const CELL = "lg:border-b lg:border-line lg:py-3.5 lg:pr-6 lg:first:pl-3 lg:last:pr-3";
/** The name of a cell on a phone. */
export const CELL_LABEL = "text-ink-2 lg:sr-only";
/** Makes a whole row lead where its link leads. */
export const ROW_LINK = "underline-offset-4 after:absolute after:inset-0 hover:underline";
