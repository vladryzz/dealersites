"use client";

import { REQUEST_CONSENT_LABEL } from "./consent";
import { Field } from "./Field";
import { LeadForm, type LeadFormProps } from "./LeadForm";

/** For someone who wants to sell or trade in a car. */
export function TradeForm(props: LeadFormProps) {
  return (
    <LeadForm
      {...props}
      type="TRADE"
      submitLabel="Send car details"
      messageLabel="Anything else about the car?"
      consentLabel={REQUEST_CONSENT_LABEL}
    >
      {(state) => (
        <>
          <div className="grid gap-x-4 gap-y-4 sm:grid-cols-2">
            <Field name="trade.year" label="Year" inputMode="numeric" autoComplete="off" state={state} />
            <Field name="trade.make" label="Make" autoComplete="off" state={state} />
            <Field name="trade.model" label="Model" autoComplete="off" state={state} />
            <Field name="trade.mileage" label="Mileage" inputMode="numeric" autoComplete="off" state={state} />
            <Field name="trade.vin" label="VIN" autoComplete="off" optional state={state} className="sm:col-span-2" />
          </div>
          <h3 className="mt-8 mb-4 text-lg font-semibold tracking-tight">How to reach you</h3>
        </>
      )}
    </LeadForm>
  );
}
