import type { ReactNode } from "react";

/** A page of plain-language terms: the title, then one section per question. */
export function PolicyPage({
  title,
  intro,
  sections,
}: {
  title: string;
  intro: ReactNode;
  sections: { heading: string; body: ReactNode }[];
}) {
  return (
    <div className="mx-auto grid max-w-7xl gap-x-16 gap-y-10 px-5 pt-8 pb-16 sm:px-8 lg:grid-cols-[5fr_7fr] lg:pt-12 lg:pb-24">
      <div className="self-start lg:sticky lg:top-[calc(var(--header)+1rem)]">
        <h1 className="text-[2.5rem] leading-[1.05] font-semibold tracking-[-0.03em] text-balance sm:text-[3.25rem] lg:text-6xl">
          {title}
        </h1>
        <p className="mt-4 max-w-sm text-lg text-pretty text-ink-2">{intro}</p>
      </div>
      <div>
        {sections.map(({ heading, body }) => (
          <section key={heading} className="border-t border-line py-7 last:border-b">
            <h2 className="text-lg font-semibold tracking-tight">{heading}</h2>
            <div className="mt-2 max-w-prose space-y-3 leading-relaxed text-pretty text-ink-2 [&_a]:font-medium [&_a]:text-ink [&_a]:underline [&_a]:underline-offset-4">
              {body}
            </div>
          </section>
        ))}
      </div>
    </div>
  );
}
