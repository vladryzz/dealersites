import type { Metadata } from "next";
import { randomUUID } from "node:crypto";
import { CallButton } from "@/components/CallButton";
import { TradeForm } from "@/components/forms/TradeForm";
import { currentDealer } from "@/dealers";
import { fullAddress } from "@/dealers/format";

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
    <div className="mx-auto grid max-w-7xl gap-x-16 gap-y-8 px-5 pt-8 pb-16 sm:px-8 lg:grid-cols-[5fr_7fr] lg:pt-12 lg:pb-24">
      <div className="self-start lg:sticky lg:top-12">
        <h1 className="text-[2.5rem] leading-[1.05] font-semibold tracking-[-0.03em] sm:text-[3.25rem] lg:text-6xl">
          Sell your car
        </h1>
        <p className="mt-4 max-w-sm text-lg text-ink-2">
          Selling or trading in? Tell us what you have and we&apos;ll reply by email.
        </p>
        <CallButton dealer={dealer} variant="quiet" className="mt-6" />
      </div>
      <section
        id="car"
        aria-labelledby="car-heading"
        className="scroll-mt-4 rounded-xl border border-line bg-surface p-5 sm:p-6"
      >
        <h2 id="car-heading" className="text-lg font-semibold tracking-tight">
          Your car
        </h2>
        <TradeForm phone={dealer.phone} idempotencyKey={randomUUID()} returnTo="/sell#car" />
      </section>
    </div>
  );
}
