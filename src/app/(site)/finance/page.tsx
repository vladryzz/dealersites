import { CalendarX2, Lock, MailX } from "lucide-react";
import type { Metadata } from "next";
import { CallButton } from "@/components/CallButton";
import { CreditApp } from "@/components/forms/CreditApp/CreditApp";
import { isPiiKeyReady } from "@/credit/crypto";
import { currentDealer } from "@/dealers";
import { telHref } from "@/dealers/format";

export async function generateMetadata(): Promise<Metadata> {
  const dealer = await currentDealer();
  return {
    title: "Apply for financing",
    description: `Send ${dealer.name} a credit application online, or call ${dealer.phone}.`,
    alternates: { canonical: "/finance" },
  };
}

// Each of these is a promise that the code in src/credit keeps. Change them together.
const PROMISES = [
  { icon: Lock, title: "Stored encrypted", text: "We encrypt your application, and the photo of your ID, before we save it." },
  { icon: MailX, title: "Kept out of email", text: "Our emails only have your name, email address and phone number." },
  { icon: CalendarX2, title: "Deleted after 90 days", text: "Your name, email address and phone number stay with the dealership." },
];

export default async function FinancePage() {
  const dealer = await currentDealer();
  return (
    <div className="mx-auto grid max-w-7xl gap-x-16 gap-y-8 px-5 pt-8 pb-16 sm:px-8 lg:grid-cols-[5fr_7fr] lg:pt-12 lg:pb-24">
      <div className="self-start lg:sticky lg:top-12">
        <h1 className="text-[2.5rem] leading-[1.05] font-semibold tracking-[-0.03em] text-balance sm:text-[3.25rem] lg:text-6xl">
          Apply for financing
        </h1>
        <p className="mt-4 text-lg text-ink-2">Six short steps. We&apos;ll confirm by email.</p>
        <h2 className="mt-8 text-lg font-semibold tracking-tight max-lg:mt-6">What happens to your details</h2>
        <ul className="mt-4 max-w-md space-y-4 max-lg:space-y-3">
          {PROMISES.map(({ icon: Icon, title, text }) => (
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
      <section aria-label="Credit application" className="self-start rounded-xl border border-line bg-surface p-5 sm:p-6 lg:p-8">
        {isPiiKeyReady() ? (
          <>
            <CreditApp
              dealerName={dealer.name}
              phone={dealer.phone}
              timeZone={dealer.timeZone}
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
            <p className="mt-5 text-ink-2">
              Would you rather talk?{" "}
              <a
                href={telHref(dealer.phone)}
                className="font-medium whitespace-nowrap text-ink tabular-nums underline underline-offset-4 hover:no-underline"
              >
                Call {dealer.phone}
              </a>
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
