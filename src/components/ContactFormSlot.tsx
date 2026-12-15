import { randomUUID } from "node:crypto";
import type { DealerConfig } from "@/dealers";
import { CallButton } from "./CallButton";
import { ContactForm } from "./forms/ContactForm";
import { HoursList } from "./HoursList";

/** The contact page's form, phone number and hours. */
export function ContactFormSlot({ dealer }: { dealer: DealerConfig }) {
  return (
    <section
      id="write"
      aria-labelledby="write-heading"
      className="scroll-mt-4 rounded-xl border border-line bg-surface p-5 sm:p-6"
    >
      <h2 id="write-heading" className="text-lg font-semibold tracking-tight">
        Send a message
      </h2>
      <ContactForm phone={dealer.phone} idempotencyKey={randomUUID()} returnTo="/contact#write" />
      <CallButton dealer={dealer} variant="quiet" className="mt-5 w-full" />
      <div className="mt-3 -mb-3">
        <HoursList dealer={dealer} />
      </div>
    </section>
  );
}
