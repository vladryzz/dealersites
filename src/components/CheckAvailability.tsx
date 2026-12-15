import type { DealerConfig } from "@/dealers";
import { CallButton } from "./CallButton";
import { HoursList } from "./HoursList";

/** "Check availability" slot of the vehicle page. Task 6 puts the lead form here, above the hours. */
export function CheckAvailability({ dealer }: { dealer: DealerConfig }) {
  return (
    <section aria-labelledby="availability-heading" className="rounded-xl border border-line bg-surface p-5 sm:p-6">
      <h2 id="availability-heading" className="text-lg font-semibold tracking-tight">
        Check availability
      </h2>
      <p className="mt-1 text-ink-2">Call to ask about this vehicle or plan a visit.</p>
      <CallButton dealer={dealer} variant="primary" className="mt-5 w-full" />
      <div className="mt-3 -mb-3">
        <HoursList dealer={dealer} />
      </div>
    </section>
  );
}
