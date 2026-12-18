import { ArrowUpRight, Star } from "lucide-react";
import type { Proof as ProofData } from "@/dealers/proof";
import { buttonClass } from "./button";
import { CountUp } from "./CountUp";
import { StepIn } from "./StepIn";

/** "2026-12" -> "December 2026" */
const monthName = (month: string) =>
  new Date(`${month}-01T00:00:00Z`).toLocaleDateString("en-US", { month: "long", year: "numeric", timeZone: "UTC" });

/** Years, cars sold and what customers wrote. Each part is there only if the dealer has confirmed it. */
export function Proof({ proof: { figures, reviews, isSample } }: { proof: ProofData }) {
  const rating = reviews?.rating;
  return (
    <section data-dark-section aria-labelledby="proof-heading" className="mt-14 bg-deep text-on-deep [--ring:#fff] lg:mt-22">
      <div className="mx-auto max-w-7xl px-5 py-14 sm:px-8 lg:py-22">
        {isSample && <p className="mb-8 text-on-deep-2">Sample numbers and reviews, not the dealer&apos;s own</p>}
        <h2 id="proof-heading" className={reviews && figures.length === 0 ? "sr-only" : "text-[1.75rem] leading-[1.15] font-semibold tracking-[-0.025em] sm:text-[2rem]"}>
          {figures.length > 0 ? "Our record so far" : "Reviews"}
        </h2>
        {figures.length > 0 && (
          <dl className="mt-8 grid gap-x-16 gap-y-8 md:grid-cols-[5fr_7fr]">
            {figures.map(({ value, suffix, label }) => (
              <div key={label} className="flex flex-col-reverse">
                <dt className="mt-2 text-lg text-on-deep-2">{label}</dt>
                <dd className="text-[5rem] leading-none font-semibold tracking-[-0.045em] sm:text-[7rem] lg:text-[10rem] xl:text-[12rem]">
                  <CountUp value={value} suffix={suffix} />
                </dd>
              </div>
            ))}
          </dl>
        )}
        {reviews && (
          <div className={figures.length > 0 ? "mt-14 border-t border-on-deep/15 pt-10 lg:mt-18" : ""}>
            <div className="flex flex-wrap items-center justify-between gap-x-8 gap-y-5">
              <div>
                <h3 className="text-[1.75rem] leading-[1.15] font-semibold tracking-[-0.025em] sm:text-[2rem]">What customers say</h3>
                {rating && (
                  <p className="mt-2 flex items-center gap-2 text-on-deep-2">
                    <Star aria-hidden className="size-4.5 shrink-0 fill-on-deep text-on-deep" strokeWidth={1.5} />
                    <span>
                      <span className="font-semibold text-on-deep tabular-nums">{rating.value.toFixed(1)} out of 5</span> from{" "}
                      {rating.count.toLocaleString("en-US")} Google {rating.count === 1 ? "review" : "reviews"}, {monthName(rating.asOf)}
                    </span>
                  </p>
                )}
              </div>
              <a href={reviews.url} className={`${buttonClass("light")} gap-2`}>
                Read all reviews on Google
                <ArrowUpRight aria-hidden className="size-4.5" strokeWidth={1.5} />
              </a>
            </div>
            <StepIn className="mt-8 grid gap-6 md:grid-cols-2 lg:grid-cols-3">
              {reviews.picks.map(({ text, author, when }, i) => (
                <li key={i} className="min-w-0 rounded-2xl bg-on-deep/10 p-6 sm:p-7">
                  <figure className="flex h-full flex-col justify-between gap-6">
                    <blockquote className="text-lg leading-relaxed text-pretty wrap-anywhere">{text}</blockquote>
                    <figcaption className="text-on-deep-2">
                      <span className="block font-medium text-on-deep">{author}</span>
                      {monthName(when)}
                    </figcaption>
                  </figure>
                </li>
              ))}
            </StepIn>
          </div>
        )}
      </div>
    </section>
  );
}
