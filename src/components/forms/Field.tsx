import type { ReactNode } from "react";
import type { LeadFormState } from "@/leads/form";

/** Fields in two columns once their `@container` is wide enough for a name in each. */
export const FIELD_GRID = "grid gap-4 @sm:grid-cols-2";
/** In that grid: a whole row, then half of one when an email address fits in it. */
export const HALF_WHEN_WIDE = "col-span-full @xl:col-span-1";

type Props = {
  name: string;
  label: string;
  state: LeadFormState;
  optional?: boolean;
  /** Several lines of text instead of one. */
  multiline?: boolean;
  type?: "text" | "email" | "tel";
  inputMode?: "numeric";
  autoComplete?: string;
  className?: string;
};

/** The look of every text field and list. */
export const CONTROL =
  "mt-1.5 block w-full rounded-[10px] border border-line-strong bg-surface px-3.5 text-base text-ink transition-colors hover:border-ink aria-invalid:border-bad";

/** What a control says about its error, which `FieldFrame` shows. */
export const errorProps = (id: string, error: string | undefined) => ({
  "aria-invalid": error ? true : undefined,
  "aria-describedby": error ? `${id}-error` : undefined,
});

export function FieldError({ id, error }: { id: string; error?: string }) {
  if (!error) return null;
  return (
    <p id={`${id}-error`} className="mt-1.5 text-bad">
      {error}
    </p>
  );
}

/** A control with its label above and its error below. */
export function FieldFrame({ id, label, note, error, className, children }: {
  id: string;
  label: string;
  /** Shown in brackets after the label. */
  note?: string;
  error?: string;
  className?: string;
  children: ReactNode;
}) {
  return (
    <div className={className}>
      <label htmlFor={id} className="font-medium">
        {label}
        {note && <span className="font-normal text-ink-2"> ({note})</span>}
      </label>
      {children}
      <FieldError id={id} error={error} />
    </div>
  );
}

/** A labelled text field that shows its own error and keeps what was typed. */
export function Field({ name, label, state, optional = false, multiline = false, className = "", ...input }: Props) {
  const invalid = state.status === "invalid" ? state : undefined;
  const error = invalid?.errors[name];
  const control = {
    id: name,
    name,
    required: !optional,
    defaultValue: invalid?.values[name],
    ...errorProps(name, error),
    className: `${CONTROL} ${multiline ? "min-h-24 resize-y py-2.5 leading-normal" : "h-12"}`,
  };
  return (
    <FieldFrame id={name} label={label} note={optional ? "optional" : undefined} error={error} className={className}>
      {multiline ? <textarea rows={3} {...control} /> : <input type="text" {...input} {...control} />}
    </FieldFrame>
  );
}
