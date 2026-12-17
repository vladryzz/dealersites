import { randomUUID } from "node:crypto";
import type { DealerConfig } from "@/dealers";
import type { PublicVehicle } from "@/inventory/query";
import { formToken } from "@/leads/bot-check";
import { CallButton } from "./CallButton";
import { AvailabilityForm } from "./forms/AvailabilityForm";
import { HoursList } from "./HoursList";

/** The vehicle page's form, phone number and hours. A sold car's form asks about similar cars. */
export function CheckAvailability({ dealer, vehicle }: { dealer: DealerConfig; vehicle: PublicVehicle }) {
  const sold = vehicle.status === "SOLD";
  return (
    <section
      id="ask"
      aria-labelledby="ask-heading"
      className="scroll-mt-4 rounded-xl border border-line bg-surface p-5 sm:p-6"
    >
      <h2 id="ask-heading" className="mb-5 text-lg font-semibold tracking-tight">
        {sold ? "Ask about similar cars" : "Check availability"}
      </h2>
      <AvailabilityForm
        phone={dealer.phone}
        smsEnabled={dealer.smsEnabled}
        idempotencyKey={randomUUID()}
        formToken={formToken(dealer.slug)}
        returnTo={`/cars/${vehicle.slug}#ask`}
        vehicleId={vehicle.id}
        sold={sold}
      />
      <CallButton dealer={dealer} variant="quiet" className="mt-5 w-full" />
      <div className="mt-3 -mb-3">
        <HoursList dealer={dealer} />
      </div>
    </section>
  );
}
