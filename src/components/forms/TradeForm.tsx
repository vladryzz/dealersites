"use client";

import { REQUEST_CONSENT_LABEL } from "./consent";
import { Field, FIELD_GRID } from "./Field";
import { LeadForm, type LeadFormProps } from "./LeadForm";

/** For someone who wants to sell or trade in a car. */
export function TradeForm(props: LeadFormProps) {
  return (
    <LeadForm
      {...props}
      type="TRADE"
      contactHeading="How to reach you"
      submitLabel="Send car details"
      consentLabel={REQUEST_CONSENT_LABEL}
    >
      {(state) => (
        <>
          <h2 className="mb-4 text-lg font-semibold tracking-tight">Your car</h2>
          <div className={FIELD_GRID}>
            <Field name="trade.year" label="Year" inputMode="numeric" autoComplete="off" state={state} />
            <Field name="trade.make" label="Make" autoComplete="off" state={state} />
            <Field name="trade.model" label="Model" autoComplete="off" state={state} />
            <Field name="trade.mileage" label="Mileage" inputMode="numeric" autoComplete="off" state={state} />
            <Field name="trade.vin" label="VIN" autoComplete="off" optional state={state} className="col-span-full" />
            <Field
              name="message"
              label="Anything else about the car?"
              multiline
              optional
              state={state}
              className="col-span-full"
            />
          </div>
        </>
      )}
    </LeadForm>
  );
}
