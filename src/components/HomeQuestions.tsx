import Link from "next/link";
import type { DealerConfig } from "@/dealers";
import { buttonClass } from "./button";
import { FaqList } from "./FaqList";

/** The rest are on /faq. */
const SHOWN = 4;

/** The dealer's first questions with their answers. */
export function HomeQuestions({ dealer: { faq } }: { dealer: DealerConfig }) {
  if (faq.length === 0) return null;
  return (
    <section aria-labelledby="questions-heading" className="mx-auto grid max-w-7xl gap-x-16 gap-y-8 px-5 pt-14 sm:px-8 lg:grid-cols-[5fr_7fr] lg:pt-22">
      <div className="self-start lg:sticky lg:top-[calc(var(--header)+2rem)]">
        <h2 id="questions-heading" className="text-[1.75rem] leading-[1.15] font-semibold tracking-[-0.025em] sm:text-[2rem]">
          Good to know
        </h2>
        {faq.length > SHOWN && (
          <Link href="/faq" prefetch={false} className={`${buttonClass("quiet")} mt-5`}>
            See all questions
          </Link>
        )}
      </div>
      <FaqList faq={faq.slice(0, SHOWN)} />
    </section>
  );
}
