import type { Metadata } from "next";
import { CallButton } from "@/components/CallButton";
import { JsonLd } from "@/components/JsonLd";
import { currentDealer } from "@/dealers";
import { faqJsonLd } from "@/inventory/json-ld";

export async function generateMetadata(): Promise<Metadata> {
  const dealer = await currentDealer();
  const { city, state } = dealer.address;
  const questions = dealer.faq.map(({ q }) => q).join(" ");
  return {
    title: "Common questions",
    description: `Common questions about ${dealer.name} in ${city}, ${state}. ${questions}`.trim(),
    alternates: { canonical: "/faq" },
  };
}

export default async function FaqPage() {
  const dealer = await currentDealer();
  return (
    <>
      <div className="mx-auto grid max-w-7xl gap-x-16 gap-y-10 px-5 pt-8 pb-16 sm:px-8 lg:grid-cols-[5fr_7fr] lg:pt-12 lg:pb-24">
        <div>
          <h1 className="text-[2.5rem] leading-[1.05] font-semibold tracking-[-0.03em] text-balance sm:text-[3.25rem] lg:text-6xl">
            Common questions
          </h1>
          <p className="mt-4 text-lg text-ink-2">Not answered here? Give us a call.</p>
          <CallButton dealer={dealer} variant="primary" className="mt-6" />
        </div>
        {/* Always open: there is nothing to expand, so it reads the same without JavaScript. */}
        <dl>
          {dealer.faq.map(({ q, a }) => (
            <div key={q} className="border-t border-line py-7 last:border-b">
              <dt className="text-2xl font-semibold tracking-tight">{q}</dt>
              <dd className="mt-2 max-w-prose text-lg leading-relaxed text-pretty whitespace-pre-line text-ink-2">{a}</dd>
            </div>
          ))}
        </dl>
      </div>
      {dealer.faq.length > 0 && <JsonLd data={faqJsonLd(dealer.faq)} />}
    </>
  );
}
