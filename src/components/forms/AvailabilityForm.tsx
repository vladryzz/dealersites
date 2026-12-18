"use client";

import { REQUEST_CONSENT_LABEL, VEHICLE_CONSENT_LABEL } from "./consent";
import { LeadForm, type LeadFormProps } from "./LeadForm";

/** The question form of a vehicle's page. For a sold car it asks about similar ones. */
export function AvailabilityForm({ vehicleId, sold, ...props }: LeadFormProps & { vehicleId: string; sold: boolean }) {
  return (
    <LeadForm
      {...props}
      type="VEHICLE"
      vehicleId={vehicleId}
      intro={
        sold ? "Tell us what you are looking for and we'll get back to you." : "Ask about this vehicle and we'll get back to you."
      }
      submitLabel={sold ? "Ask about similar cars" : "Check availability"}
      messageLabel={sold ? "What are you looking for?" : "Message"}
      consentLabel={sold ? REQUEST_CONSENT_LABEL : VEHICLE_CONSENT_LABEL}
    />
  );
}
