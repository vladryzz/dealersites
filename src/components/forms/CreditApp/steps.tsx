import { HOUSING, STATES, TIME, WORK_STATUS } from "@/credit/schema";
import { FIELD_GRID, HALF_WHEN_WIDE } from "../Field";
import { hasJob, type StepProps } from "./draft";
import { CheckField, ChoiceField, DateField, MoneyField, SsnField, StateField, TextField } from "./fields";
import { ScanField } from "./ScanField";

const WHOLE_ROW = "col-span-full";

export function YouStep(props: StepProps) {
  return (
    <div className={FIELD_GRID}>
      <TextField {...props} name="firstName" label="First name" autoComplete="given-name" />
      <TextField {...props} name="lastName" label="Last name" autoComplete="family-name" />
      <TextField {...props} name="phone" label="Phone" note="optional" type="tel" autoComplete="tel" className={HALF_WHEN_WIDE} />
      <TextField {...props} name="email" label="Email" type="email" autoComplete="email" autoCapitalize="none" className={HALF_WHEN_WIDE} />
      <DateField {...props} name="dob" label="Date of birth" className={HALF_WHEN_WIDE} />
    </div>
  );
}

export function HomeStep(props: StepProps) {
  return (
    <div className="space-y-6">
      <div className="grid grid-cols-2 gap-4 @sm:grid-cols-4">
        <TextField {...props} name="street" label="Street address" autoComplete="street-address" className={WHOLE_ROW} />
        <TextField {...props} name="city" label="City" autoComplete="address-level2" className="col-span-2" />
        <StateField {...props} name="state" label="State" states={STATES} autoComplete="address-level1" />
        <TextField {...props} name="zip" label="ZIP code" inputMode="numeric" autoComplete="postal-code" />
      </div>
      <ChoiceField {...props} name="housing" label="Do you rent or own?" options={HOUSING} />
      <ChoiceField {...props} name="timeAtAddress" label="Time at this address" options={TIME} />
    </div>
  );
}

export function IdStep({ onChooseScan, onRemoveScan, ...props }: StepProps & { onChooseScan: (file: File) => void; onRemoveScan: () => void }) {
  const { draft, errors, change } = props;
  return (
    <div className="space-y-6">
      <p className="-mt-3 text-ink-2">Everything here is optional.</p>
      <ScanField scan={draft.scan} error={errors.idScan} onChoose={onChooseScan} onRemove={onRemoveScan} />
      <CheckField id="noLicense" checked={draft.noLicense} onChange={(noLicense) => change({ noLicense })}>
        I don&apos;t have a driver&apos;s license
      </CheckField>
      {!draft.noLicense && (
        <div className={FIELD_GRID}>
          <TextField {...props} name="licenseNumber" label="License number" autoCapitalize="characters" />
          <StateField {...props} name="licenseState" label="License state" states={STATES} />
          <DateField {...props} name="licenseExpires" label="License expires" />
        </div>
      )}
    </div>
  );
}

export function WorkStep(props: StepProps) {
  const isSelfEmployed = props.draft.workStatus === "SELF_EMPLOYED";
  return (
    <div className="space-y-6">
      <ChoiceField {...props} name="workStatus" label="Work status" options={WORK_STATUS} />
      {hasJob(props.draft) && (
        <>
          <ChoiceField {...props} name="timeAtJob" label={isSelfEmployed ? "Time in business" : "Time at this job"} options={TIME} />
          <TextField {...props} name="employer" label={isSelfEmployed ? "Business name" : "Employer"} note="optional" autoComplete="organization" />
        </>
      )}
      <MoneyField {...props} name="monthlyIncome" label="Monthly income" note="before taxes" />
    </div>
  );
}

export function CreditCheckStep(props: StepProps) {
  return (
    <div className="space-y-6">
      <MoneyField {...props} name="downPayment" label="Down payment" note="0 for none" />
      <SsnField {...props} name="ssn" label="Social Security number" />
    </div>
  );
}
