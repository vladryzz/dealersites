import type { Metadata } from "next";
import Link from "next/link";
import { buttonClass } from "@/components/button";
import { CallButton } from "@/components/CallButton";
import { BLEED_RIGHT, DealerSign, hoursFacts } from "@/components/DealerSign";
import { currentDealer } from "@/dealers";
import { directionsHref, fullAddress, hoursText } from "@/dealers/format";

export async function generateMetadata(): Promise<Metadata> {
  const dealer = await currentDealer();
  return {
    title: "Hours and directions",
    description: `Visit ${dealer.name} at ${fullAddress(dealer)}. Hours: ${hoursText(dealer.hours)}.`,
    alternates: { canonical: "/visit" },
  };
}

export default async function VisitPage() {
  const dealer = await currentDealer();
  const { street, city, state, zip } = dealer.address;
  return (
    <div className="mx-auto max-w-7xl px-5 pt-8 pb-16 sm:px-8 lg:pt-12 lg:pb-24">
      <div className="flex flex-wrap items-end justify-between gap-x-8 gap-y-6">
        <h1 className="text-[2.5rem] leading-[1.05] font-semibold tracking-[-0.03em] sm:text-[3.25rem] lg:text-6xl">
          Visit us
        </h1>
        <div className="flex gap-3 max-sm:w-full">
          <a href={directionsHref(dealer)} className={`${buttonClass("primary")} max-sm:grow`}>
            Get directions
          </a>
          <CallButton dealer={dealer} variant="quiet" shortOnPhones />
        </div>
      </div>
      <div className={`mt-8 lg:mt-10 ${BLEED_RIGHT}`}>
        <DealerSign
          text={street}
          label={street}
          facts={[{ label: "City", value: `${city}, ${state} ${zip}` }, ...hoursFacts(dealer)]}
        />
      </div>
      <p className="mt-8 text-ink-2">
        Questions before you come?{" "}
        <Link
          href="/contact"
          className="-my-2.5 inline-block py-2.5 font-medium text-ink underline underline-offset-4 hover:no-underline"
        >
          Contact us
        </Link>
      </p>
    </div>
  );
}
