import Link from "next/link";
import { buttonClass } from "./button";

const CARD = "flex flex-col items-start rounded-2xl p-6 sm:p-9";
const HEADING = "text-[1.75rem] leading-[1.15] font-semibold tracking-[-0.025em] sm:text-[2rem]";

/** After the cars: selling one, beside paying for one. */
export function NextSteps() {
  return (
    <div className="mx-auto grid max-w-7xl gap-6 px-5 pt-14 sm:px-8 md:grid-cols-2 lg:pt-18">
      <section aria-labelledby="sell-heading" className={`${CARD} bg-deep text-on-deep outline-on-deep`}>
        <h2 id="sell-heading" className={HEADING}>
          Have a car to sell?
        </h2>
        <p className="mt-2.5 mb-7 max-w-110 text-pretty">Tell us about it and we&apos;ll get back to you by email.</p>
        <Link href="/sell" prefetch={false} className={`${buttonClass("light")} mt-auto outline-white`}>
          Describe your car
        </Link>
      </section>
      <section aria-labelledby="finance-heading" className={`${CARD} bg-tint`}>
        <h2 id="finance-heading" className={HEADING}>
          Apply for financing
        </h2>
        {/* A promise that the code in src/credit keeps; see PROMISES on the financing page. */}
        <p className="mt-2.5 mb-7 max-w-110 text-pretty text-ink-2">
          Six short steps. Sensitive details are stored encrypted and deleted after 90 days.
        </p>
        <Link href="/finance" prefetch={false} className={`${buttonClass("primary")} mt-auto`}>
          Start application
        </Link>
      </section>
    </div>
  );
}
