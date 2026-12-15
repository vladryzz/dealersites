import type { DealerConfig } from "@/dealers";
import { CallButton } from "./CallButton";
import { HoursList } from "./HoursList";

/** Contact form slot of the contact page. Task 6 puts the form here, above the call button. */
export function ContactFormSlot({ dealer }: { dealer: DealerConfig }) {
  return (
    <section aria-labelledby="call-heading" className="rounded-xl border border-line bg-surface p-5 sm:p-6">
      <h2 id="call-heading" className="text-lg font-semibold tracking-tight">
        Call us
      </h2>
      <p className="mt-1 text-ink-2">Ask about a vehicle or plan a visit.</p>
      <CallButton dealer={dealer} variant="primary" className="mt-5 w-full" />
      <div className="mt-3 -mb-3">
        <HoursList dealer={dealer} />
      </div>
    </section>
  );
}
