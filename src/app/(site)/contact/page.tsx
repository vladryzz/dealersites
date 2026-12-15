import type { Metadata } from "next";
import { buttonClass } from "@/components/button";
import { ContactFormSlot } from "@/components/ContactFormSlot";
import { HoursList } from "@/components/HoursList";
import { currentDealer } from "@/dealers";
import { directionsHref, fullAddress } from "@/dealers/format";

export async function generateMetadata(): Promise<Metadata> {
  const dealer = await currentDealer();
  return {
    title: "Contact us",
    description: `Send ${dealer.name} a message, call ${dealer.phone}, or stop by ${fullAddress(dealer)}.`,
    alternates: { canonical: "/contact" },
  };
}

export default async function ContactPage() {
  const dealer = await currentDealer();
  const { street, city, state, zip } = dealer.address;
  return (
    // On phones: headline, the form, then address and hours. Wide: those two fill the column beside the form.
    <div className="mx-auto grid max-w-7xl gap-x-16 gap-y-8 px-5 pt-8 pb-16 sm:px-8 lg:grid-cols-[5fr_7fr] lg:grid-rows-[auto_1fr] lg:pt-12 lg:pb-24">
      <h1 className="text-[2.5rem] leading-[1.05] font-semibold tracking-[-0.03em] sm:text-[3.25rem] lg:text-6xl">
        Contact us
      </h1>
      <div className="lg:row-span-2">
        <ContactFormSlot dealer={dealer} />
      </div>
      <section aria-labelledby="stop-by-heading" className="flex flex-col">
        <div className="lg:my-auto">
          <h2 id="stop-by-heading" className="text-lg font-semibold">
            Stop by
          </h2>
          <address className="mt-2 text-3xl leading-tight font-semibold tracking-tight not-italic">
            {street}
            <br />
            {city}, {state} {zip}
          </address>
          <a href={directionsHref(dealer)} className={`${buttonClass("quiet")} mt-6`}>
            Get directions
          </a>
        </div>
        <div className="mt-8 rounded-xl border border-line bg-surface px-6 py-3">
          <HoursList dealer={dealer} />
        </div>
      </section>
    </div>
  );
}
