import type { DealerConfig } from "@/dealers";
import { groupHours } from "@/dealers/format";

/** From the page margin to the right edge of the window, as a negative margin and as padding. */
export const BLEED_RIGHT = "-mr-5 sm:-mr-8 xl:mr-[calc(-2rem-(100vw-80rem)/2)]";
const PAGE_MARGIN_RIGHT = "pr-5 sm:pr-8 xl:pr-[calc(2rem+(100vw-80rem)/2)]";

type Fact = { label: string; value: string };

/** The dealer's hours as facts for the sign: one per group of days. */
export function hoursFacts(dealer: DealerConfig): Fact[] {
  return groupHours(dealer.hours).map(({ days, hours }) => ({ label: days, value: hours }));
}

/** Roughly how wide the text is at font size 100, set a little tight. */
function lineWidth(text: string): number {
  const widths = [...text].map((c) => (c === " " ? 23 : /[a-z0-9]/.test(c) ? 58 : 68));
  return Math.round(0.95 * widths.reduce((sum, w) => sum + w, 0));
}

/**
 * Like the sign out front: one line of text set exactly as wide as the panel, then facts under it.
 * Put it in a box with BLEED_RIGHT. `textLength` adjusts the letter spacing to make up what
 * lineWidth gets wrong, so any text fits the line.
 * The big line is hidden from screen readers unless it has a `label`.
 */
export function DealerSign({ text, label, facts }: { text: string; label?: string; facts: Fact[] }) {
  const width = lineWidth(text);
  // As one line it would be too small to read on a phone.
  const isLong = text.length > 24;
  return (
    <div className={`rounded-l-[18px] bg-deep py-8 pl-5 text-on-deep sm:py-10 sm:pl-10 ${PAGE_MARGIN_RIGHT}`}>
      {isLong && <p className="text-3xl leading-tight font-semibold tracking-tight text-balance sm:hidden">{text}</p>}
      <svg
        {...(label ? { role: "img", "aria-label": label } : { "aria-hidden": true })}
        viewBox={`0 0 ${width} 72`}
        className={`w-full overflow-visible fill-current ${isLong ? "max-sm:hidden" : ""}`}
      >
        <text y="72" textLength={width} className="text-[100px] font-semibold">
          {text}
        </text>
      </svg>
      <dl className="mt-8 grid gap-x-4 gap-y-5 border-t border-on-deep/15 pt-6 max-sm:grid-cols-2 sm:mt-10 sm:grid-flow-col sm:gap-x-8 sm:justify-between">
        {facts.map(({ label, value }) => (
          <div key={label}>
            <dt className="text-sm text-on-deep-2">{label}</dt>
            <dd className="mt-1 font-medium tabular-nums">{value}</dd>
          </div>
        ))}
      </dl>
    </div>
  );
}
