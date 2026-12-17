import { randomUUID } from "node:crypto";
import type { DealerConfig } from "@/dealers";
import { formToken } from "@/leads/bot-check";
import { CallButton } from "./CallButton";
import { ContactForm } from "./forms/ContactForm";

/** The contact page's form and phone number. */
export function ContactFormSlot({ dealer }: { dealer: DealerConfig }) {
  return (
    <section
      id="write"
      aria-labelledby="write-heading"
      className="scroll-mt-4 rounded-xl border border-line bg-surface p-5 sm:p-6"
    >
      <h2 id="write-heading" className="mb-5 text-lg font-semibold tracking-tight">
        Send a message
      </h2>
      <ContactForm phone={dealer.phone} smsEnabled={dealer.smsEnabled} idempotencyKey={randomUUID()} formToken={formToken(dealer.slug)} returnTo="/contact#write" />
      <CallButton dealer={dealer} variant="quiet" className="mt-5 w-full" />
    </section>
  );
}
