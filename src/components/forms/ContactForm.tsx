"use client";

import { REQUEST_CONSENT_LABEL } from "./consent";
import { LeadForm, type LeadFormProps } from "./LeadForm";

export function ContactForm(props: LeadFormProps) {
  return (
    <LeadForm
      {...props}
      type="CONTACT"
      intro="Ask about a vehicle or plan a visit. We'll get back to you."
      submitLabel="Send message"
      messageLabel="Message"
      consentLabel={REQUEST_CONSENT_LABEL}
    />
  );
}
