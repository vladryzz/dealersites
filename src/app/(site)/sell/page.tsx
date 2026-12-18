import type { Metadata } from "next";
import { randomUUID } from "node:crypto";
import { CallButton } from "@/components/CallButton";
import { TradeForm } from "@/components/forms/TradeForm";
import { VisitBlock } from "@/components/VisitBlock";
import { currentDealer } from "@/dealers";
import { fullAddress } from "@/dealers/format";
import { formToken } from "@/leads/bot-check";

export async function generateMetadata(): Promise<Metadata> {
  const dealer = await currentDealer();
  return {
    title: "Sell your car",
    description: `Tell ${dealer.name} about the car you want to sell or trade in. Visit us at ${fullAddress(dealer)}.`,
    alternates: { canonical: "/sell" },
  };
}

export default async function SellPage() {
  const dealer = await currentDealer();
  return (
    <>
      <div className="mx-auto max-w-7xl px-5 pt-8 pb-6 sm:px-8 lg:pt-12">
        <h1 className="text-[2.5rem] leading-[1.05] font-semibold tracking-[-0.03em] sm:text-[3.25rem] lg:text-6xl">
          Sell your car
        </h1>
        <p className="mt-4 text-lg text-ink-2">
          Selling or trading in? Tell us what you have and we&apos;ll get back to you.
        </p>
        <section
          id="car"
          aria-label="Car details"
          className="mt-8 scroll-mt-4 rounded-2xl border border-line bg-surface p-5 sm:p-6 lg:mt-10 lg:p-9"
        >
          <TradeForm phone={dealer.phone} smsEnabled={dealer.smsEnabled} idempotencyKey={randomUUID()} formToken={formToken(dealer.slug)} returnTo="/sell#car" />
          <CallButton dealer={dealer} variant="quiet" className="mt-5 max-lg:w-full" />
        </section>
      </div>
      <VisitBlock dealer={dealer} className="pb-16 lg:pb-22" />
    </>
  );
}
