import { CalendarX2, Lock, MailX } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { CallButton } from "@/components/CallButton";
import { CreditApp } from "@/components/forms/CreditApp/CreditApp";
import { isPiiKeyReady } from "@/credit/crypto";
import { currentDealer } from "@/dealers";
import { telHref } from "@/dealers/format";
import { vehicleTitle } from "@/inventory/format";
import { getVehicle } from "@/inventory/query";
import { formToken } from "@/leads/bot-check";

export async function generateMetadata(): Promise<Metadata> {
  const dealer = await currentDealer();
  return {
    title: "Apply for financing",
    description: `Send ${dealer.name} a credit application online, or call ${dealer.phone}.`,
    alternates: { canonical: "/finance" },
  };
}

type Props = { searchParams: Promise<{ car?: string | string[] }> };

// Each of these is a promise that the code in src/credit keeps. Change them together. `kept` is what the lead
// holds and DealerCenter gets.
const promises = (kept: string) => [
  {
    icon: Lock,
    title: "Stored encrypted",
    text: `Everything except ${kept} is encrypted before we save it, including the photo of your ID.`,
  },
  {
    icon: MailX,
    title: "Kept out of email",
    text: `Nothing from your application goes into our emails except ${kept}.`,
  },
  {
    icon: CalendarX2,
    title: "Deleted after 90 days",
    text: `After that we keep only ${kept}, and the fact that you applied.`,
  },
];

export default async function FinancePage({ searchParams }: Props) {
  const dealer = await currentDealer();
  const { car: slug } = await searchParams;
  const vehicle = typeof slug === "string" ? await getVehicle(dealer.slug, slug) : null;
  const car = vehicle?.status === "LISTED" ? { id: vehicle.id, title: vehicleTitle(vehicle) } : undefined;
  const kept = car ? "your name, email address, phone number and the car you chose" : "your name, email address and phone number";
  // The form says in `data-credit-stage` how far it is. On phones it comes first after the first step.
  return (
    <div className="group/page mx-auto grid max-w-7xl gap-x-16 gap-y-8 px-5 pt-8 pb-16 sm:px-8 lg:grid-cols-[5fr_7fr] lg:pt-12 lg:pb-24">
      <div className="self-start max-lg:group-has-data-[credit-stage=later]/page:sr-only max-lg:group-has-data-[credit-stage=sent]/page:sr-only lg:sticky lg:top-[calc(var(--header)+1rem)]">
        <h1 className="text-[2.5rem] leading-[1.05] font-semibold tracking-[-0.03em] text-balance sm:text-[3.25rem] lg:text-6xl">
          Apply for financing
        </h1>
        <p className="mt-4 text-lg text-ink-2 group-has-data-[credit-stage=sent]/page:hidden max-lg:group-has-data-[credit-stage=later]/page:hidden">
          Six short steps. Then we&apos;ll get back to you.
        </p>
        <div className="max-lg:group-has-data-[credit-stage=later]/page:hidden max-lg:group-has-data-[credit-stage=sent]/page:hidden">
          <h2 className="mt-8 text-lg font-semibold tracking-tight max-lg:mt-6">What happens to your details</h2>
          <ul className="mt-4 max-w-md space-y-4 max-lg:space-y-3">
            {promises(kept).map(({ icon: Icon, title, text }) => (
              <li key={title} className="flex gap-3">
                <Icon aria-hidden className="mt-0.5 size-5 shrink-0 text-ink-2" strokeWidth={1.5} />
                <p className="text-pretty text-ink-2">
                  <span className="block font-medium text-ink">{title}</span>
                  {text}
                </p>
              </li>
            ))}
          </ul>
        </div>
      </div>
      <section aria-label="Credit application" className="self-start rounded-2xl border border-line bg-surface p-5 sm:p-6 lg:p-9">
        {isPiiKeyReady() ? (
          <>
            <CreditApp
              dealerName={dealer.name}
              phone={dealer.phone}
              timeZone={dealer.timeZone}
              car={car}
              formToken={formToken(dealer.slug)}
              fallback={
                <>
                  <noscript>
                    <style>{".credit-loading{display:none}.credit-no-js{display:block}"}</style>
                  </noscript>
                  <div className="credit-no-js hidden">
                    <p className="text-lg font-semibold tracking-tight">The online application needs JavaScript</p>
                    <p className="mt-2 text-ink-2">Please call us and we&apos;ll go from there.</p>
                  </div>
                  <p className="credit-loading text-ink-2">The application is loading. If it doesn&apos;t appear, please call us.</p>
                </>
              }
            />
            {/* The confirmation of a held application has the number itself. */}
            <p className="mt-5 text-ink-2 group-has-data-credit-held/page:hidden">
              Would you rather talk?{" "}
              <a
                href={telHref(dealer.phone)}
                className="font-medium whitespace-nowrap text-ink tabular-nums underline underline-offset-4 hover:no-underline"
              >
                Call {dealer.phone}
              </a>
            </p>
            <p className="mt-2 hidden text-ink-2 group-has-data-credit-held/page:mt-5 max-lg:group-has-data-[credit-stage=later]/page:block max-lg:group-has-data-[credit-stage=sent]/page:block">
              <Link href="/privacy" target="_blank" className="font-medium text-ink underline underline-offset-4 hover:no-underline">
                How we handle your details<span className="sr-only"> (opens in a new tab)</span>
              </Link>
            </p>
          </>
        ) : (
          <>
            <h2 className="text-lg font-semibold tracking-tight">We can&apos;t take applications online right now</h2>
            <p className="mt-2 text-ink-2">Call us and we&apos;ll go from there.</p>
            <CallButton dealer={dealer} variant="quiet" className="mt-5 w-full" />
          </>
        )}
      </section>
    </div>
  );
}
