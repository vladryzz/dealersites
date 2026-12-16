import { ChevronDown, Eye, EyeOff } from "lucide-react";
import { type InputHTMLAttributes, type ReactNode, useState } from "react";
import { Checkbox } from "../Checkbox";
import { CONTROL, errorProps, FieldError, FieldFrame } from "../Field";
import { type StepProps, type TextName, tidy } from "./draft";

// No field has a `name`, except radio buttons, which need one to work as a group. Should the browser
// ever submit the form by itself, it has nothing to send.

type FieldProps = StepProps & { name: TextName; label: string; note?: string; className?: string };

type TextProps = FieldProps & Pick<InputHTMLAttributes<HTMLInputElement>, "type" | "inputMode" | "autoComplete" | "autoCapitalize"> & {
  hidden?: boolean;
  children?: ReactNode;
};

/**
 * Browser and password manager extras stay off unless `autoComplete` asks for them. Some browsers
 * send what is typed to an online spelling checker, so that is off everywhere.
 */
export function TextField({ draft, errors, change, name, label, note, className, hidden = false, autoComplete = "off", children, ...input }: TextProps) {
  return (
    <FieldFrame id={name} label={label} note={note} error={errors[name]} className={className}>
      <div className="relative">
        <input
          type="text"
          {...input}
          id={name}
          value={draft[name]}
          onChange={(event) => change({ [name]: event.target.value })}
          onBlur={() => change({ [name]: tidy(name, draft[name]) })}
          autoComplete={autoComplete}
          autoCorrect="off"
          spellCheck={false}
          {...(autoComplete === "off" && { "data-1p-ignore": true, "data-lpignore": "true" })}
          {...errorProps(name, errors[name])}
          className={`${CONTROL} h-12 ${hidden ? "masked" : ""} ${children ? "pr-24" : ""}`}
        />
        {children}
      </div>
    </FieldFrame>
  );
}

export const DateField = (props: FieldProps) => <TextField {...props} note="MM/DD/YYYY" inputMode="numeric" />;
export const MoneyField = (props: FieldProps) => <TextField {...props} inputMode="decimal" />;

/**
 * Masked until the visitor asks to see it. Not a password field: browsers offer to save those, and
 * this must not end up among somebody's saved passwords.
 */
export function SsnField(props: FieldProps) {
  const [isShown, setIsShown] = useState(false);
  const Icon = isShown ? EyeOff : Eye;
  return (
    <TextField {...props} inputMode="numeric" hidden={!isShown}>
      <button
        type="button"
        onClick={() => setIsShown(!isShown)}
        aria-label={`${isShown ? "Hide" : "Show"} Social Security number`}
        className="absolute inset-y-1 right-1 inline-flex cursor-pointer items-center gap-2 rounded-md px-3 font-medium text-ink-2 transition-colors hover:bg-well hover:text-ink"
      >
        <Icon aria-hidden className="size-4.5" strokeWidth={1.5} />
        {isShown ? "Hide" : "Show"}
      </button>
    </TextField>
  );
}

export function StateField({ draft, errors, change, name, label, note, className, states, autoComplete = "off" }: FieldProps & { states: string[]; autoComplete?: string }) {
  return (
    <FieldFrame id={name} label={label} note={note} error={errors[name]} className={className}>
      <div className="relative">
        <select
          id={name}
          value={draft[name]}
          onChange={(event) => change({ [name]: event.target.value })}
          autoComplete={autoComplete}
          {...errorProps(name, errors[name])}
          className={`${CONTROL} h-12 cursor-pointer appearance-none pr-10`}
        >
          <option value="">Choose</option>
          {states.map((state) => (
            <option key={state}>{state}</option>
          ))}
        </select>
        <ChevronDown aria-hidden className="pointer-events-none absolute top-3.5 right-3 size-5 text-ink-2" strokeWidth={1.5} />
      </div>
    </FieldFrame>
  );
}

/** A few options, all in view. */
export function ChoiceField({ draft, errors, change, name, label, options, className = "" }: FieldProps & { options: Record<string, string> }) {
  const error = errors[name];
  return (
    <fieldset role="radiogroup" {...errorProps(name, error)} className={`group min-w-0 ${className}`}>
      <legend className="font-medium">{label}</legend>
      <div className="mt-1.5 grid grid-cols-2 gap-2 @lg:grid-cols-4">
        {Object.entries(options).map(([value, text]) => (
          <label
            key={value}
            className="flex min-h-12 cursor-pointer items-center justify-center rounded-[10px] border border-line-strong bg-surface px-2 py-2 text-center leading-tight transition-colors group-aria-invalid:border-bad hover:border-ink has-checked:border-ink has-checked:bg-ink has-checked:text-bg has-focus-visible:outline-2 has-focus-visible:outline-offset-3 has-focus-visible:outline-ink"
          >
            <input
              type="radio"
              name={name}
              value={value}
              checked={draft[name] === value}
              onChange={() => change({ [name]: value })}
              className="sr-only"
            />
            {text}
          </label>
        ))}
      </div>
      <FieldError id={name} error={error} />
    </fieldset>
  );
}

export function CheckField({ id, checked, onChange, error, children }: {
  id: string;
  checked: boolean;
  onChange: (checked: boolean) => void;
  error?: string;
  children: ReactNode;
}) {
  return (
    <div>
      <div className="flex gap-3">
        <Checkbox id={id} checked={checked} onChange={(event) => onChange(event.target.checked)} {...errorProps(id, error)} />
        <label htmlFor={id} className="cursor-pointer">
          {children}
        </label>
      </div>
      <FieldError id={id} error={error} />
    </div>
  );
}
