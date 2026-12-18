import type { Metadata } from "next";
import { CallButton } from "@/components/CallButton";
import { FaqList } from "@/components/FaqList";
import { JsonLd } from "@/components/JsonLd";
import { currentDealer } from "@/dealers";
import { faqJsonLd } from "@/inventory/json-ld";

export async function generateMetadata(): Promise<Metadata> {
  const dealer = await currentDealer();
  const { city, state } = dealer.address;
  // Search results show about two of them.
  const questions = dealer.faq.slice(0, 2).map(({ q }) => q).join(" ");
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
        <FaqList faq={dealer.faq} />
      </div>
      {dealer.faq.length > 0 && <JsonLd data={faqJsonLd(dealer.faq)} />}
    </>
  );
}
