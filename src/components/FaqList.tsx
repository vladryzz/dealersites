import type { DealerConfig } from "@/dealers";

/** A phone number never breaks across lines: "(503) 386-2867". */
const keepPhone = (text: string) => text.replace(/(\(\d{3}\)) (?=\d{3}-\d{4})/g, "$1\u00a0");

/** Always open: there is nothing to expand, so it reads the same without JavaScript. */
export function FaqList({ faq, className = "" }: { faq: DealerConfig["faq"]; className?: string }) {
  return (
    <dl className={className}>
      {faq.map(({ q, a }) => (
        <div key={q} className="border-t border-line py-7 last:border-b">
          <dt className="text-2xl font-semibold tracking-tight text-pretty">{q}</dt>
          <dd className="mt-2 max-w-prose text-lg leading-relaxed text-pretty whitespace-pre-line text-ink-2">{keepPhone(a)}</dd>
        </div>
      ))}
    </dl>
  );
}
