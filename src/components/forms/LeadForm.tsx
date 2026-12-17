"use client";

import Link from "next/link";
import { type FormEvent, type MouseEvent, type ReactNode, useActionState, useEffect, useRef, useState } from "react";
import { type LeadFormState, readLeadForm, START } from "@/leads/form";
import type { LeadInput } from "@/leads/schema";
import { submitLeadForm } from "@/leads/submit";
import { buttonClass } from "../button";
import { Checkbox } from "./Checkbox";
import { Confirmation } from "./Confirmation";
import { Field, FIELD_GRID, HALF_WHEN_WIDE } from "./Field";
import { HeldConfirmation } from "./HeldConfirmation";
import { HiddenField } from "./HiddenField";
import { KeepPhoneWhole } from "./KeepPhoneWhole";
import { useFormToken } from "./useFormToken";

/** What every lead form needs from the page that shows it. */
export type LeadFormProps = {
  /** Only the number: the rest of the dealer's config must not reach the browser. */
  phone: string;
  /** Whether the dealer sends texts. Without that there is nothing to agree to. */
  smsEnabled: boolean;
  /** Made by the server for this page view. */
  idempotencyKey: string;
  /** Made by the server too: says when the form was opened. */
  formToken: string;
  /** This page's path and the id of the section around the form. Without JavaScript the answer opens there. */
  returnTo: string;
};

type Props = LeadFormProps & {
  type: LeadInput["type"];
  /** A line above the fields. It leaves with them once the form is sent. */
  intro?: string;
  submitLabel: string;
  /** Left out when `children` ends with a message field of its own. */
  messageLabel?: string;
  consentLabel: string;
  vehicleId?: string;
  /** Heading of the contact details, for a form that has more than those. */
  contactHeading?: string;
  /** Fields that come first. On wide screens they get their own column beside the contact details. */
  children?: (state: LeadFormState) => ReactNode;
};

/** The form, or its confirmation. "Send another message" starts over with a new key. */
export function LeadForm(props: Props) {
  const [idempotencyKey, setIdempotencyKey] = useState(props.idempotencyKey);
  const [round, setRound] = useState(0);
  const tokenToSend = useFormToken(props.formToken);
  return (
    <LeadFormRound
      key={round}
      {...props}
      idempotencyKey={idempotencyKey}
      tokenToSend={tokenToSend}
      isRestart={round > 0}
      onRestart={() => {
        setIdempotencyKey(crypto.randomUUID());
        setRound(round + 1);
      }}
    />
  );
}

function LeadFormRound({
  phone,
  smsEnabled,
  idempotencyKey,
  formToken,
  tokenToSend,
  returnTo,
  type,
  intro,
  submitLabel,
  messageLabel,
  consentLabel,
  vehicleId,
  contactHeading,
  children,
  isRestart,
  onRestart,
}: Props & { tokenToSend: () => Promise<string>; isRestart: boolean; onRestart: () => void }) {
  // Without JavaScript the browser posts the form to `action` and the page comes back with this state.
  const [postedState, action, isPosting] = useActionState(submitLeadForm, START, returnTo);
  // With JavaScript, `send` handles the submit, so a lost connection can't wipe what was typed.
  const [sentState, setSentState] = useState<LeadFormState>();
  const [isSending, setIsSending] = useState(false);
  const isBusy = useRef(false);
  const form = useRef<HTMLFormElement>(null);
  const confirmation = useRef<HTMLDivElement>(null);
  const hasAnswer = useRef(false);

  const state = sentState ?? postedState;
  const isPending = isSending || isPosting;
  const key = state.status === "invalid" ? state.idempotencyKey : idempotencyKey;

  async function send(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (isBusy.current || isPosting) return; // a double click
    isBusy.current = true;
    setIsSending(true);
    const data = new FormData(event.currentTarget);
    data.set("formToken", await tokenToSend());
    let next: LeadFormState;
    try {
      next = await submitLeadForm(START, data);
    } catch {
      // The connection broke or the site was updated. The lead may have been saved all the same; sending
      // it again unchanged does not save it twice.
      const error = `We could not confirm that this was sent. Please try again, or call us at ${phone}.`;
      next = { status: "invalid", errors: { form: error }, values: readLeadForm(data).values, idempotencyKey: key };
    }
    hasAnswer.current = true;
    isBusy.current = false;
    setSentState(next);
    setIsSending(false);
  }

  // Each answer moves focus to what needs attention, which also makes screen readers read it.
  useEffect(() => {
    if (!hasAnswer.current) return;
    hasAnswer.current = false;
    const target =
      confirmation.current ??
      form.current?.querySelector<HTMLElement>('[aria-invalid="true"]') ??
      form.current?.querySelector<HTMLElement>("[data-form-error]");
    target?.focus();
  }, [sentState]);

  useEffect(() => {
    if (isRestart) form.current?.querySelector<HTMLElement>("input:not([type=hidden]):not([tabindex])")?.focus();
  }, [isRestart]);

  if (state.status === "sent" || state.status === "held") {
    const again = (
      <a
        href={returnTo.split("#")[0]}
        onClick={(event: MouseEvent) => {
          event.preventDefault();
          onRestart();
        }}
        className="mt-2 -mb-2 inline-flex min-h-11 items-center font-medium underline underline-offset-4 hover:no-underline"
      >
        Send another message
      </a>
    );
    if (state.status === "held") {
      return (
        <HeldConfirmation ref={confirmation} text={`Thanks, ${state.firstName}. We have your message.`} phone={phone}>
          {again}
        </HeldConfirmation>
      );
    }
    return (
      <Confirmation ref={confirmation} text={`Thanks, ${state.firstName}. We're sending a reply to`} email={state.email}>
        {again}
      </Confirmation>
    );
  }

  const errors = state.status === "invalid" ? state.errors : {};
  const values = state.status === "invalid" ? state.values : {};
  const fieldErrorCount = Object.keys(errors).filter((name) => name !== "form").length;
  const problem =
    errors.form ?? (fieldErrorCount > 0 && `Please check ${fieldErrorCount === 1 ? "1 field" : `${fieldErrorCount} fields`} below.`);
  return (
    // noValidate: the server checks every field, so errors look and read the same for everyone.
    <form ref={form} action={action} onSubmit={send} noValidate>
      {intro && <p className="-mt-4 mb-5 text-ink-2">{intro}</p>}
      <input type="hidden" name="type" value={type} />
      <input type="hidden" name="idempotencyKey" value={key} />
      {vehicleId && <input type="hidden" name="vehicleId" value={vehicleId} />}
      {/* For a browser without JavaScript. With it, `send` puts in the newest one. */}
      <input type="hidden" name="formToken" value={(state.status === "invalid" && state.formToken) || formToken} />
      <HiddenField />

      <div role="alert">
        {problem && (
          <p data-form-error tabIndex={-1} className="mb-5 rounded-lg border border-bad px-3.5 py-3 text-bad outline-none">
            <KeepPhoneWhole text={problem} phone={phone} />
          </p>
        )}
      </div>

      <div className={children ? "grid gap-x-12 gap-y-8 lg:grid-cols-2" : undefined}>
        {children && <div className="@container">{children(state)}</div>}
        <div className="@container">
          {contactHeading && <h2 className="mb-4 text-lg font-semibold tracking-tight">{contactHeading}</h2>}
          <div className={FIELD_GRID}>
            <Field name="firstName" label="First name" autoComplete="given-name" state={state} />
            <Field name="lastName" label="Last name" autoComplete="family-name" state={state} />
            <Field name="email" label="Email" type="email" autoComplete="email" state={state} className={HALF_WHEN_WIDE} />
            <Field name="phone" label="Phone" type="tel" autoComplete="tel" optional state={state} className={HALF_WHEN_WIDE} />
            {messageLabel && (
              <Field name="message" label={messageLabel} multiline optional state={state} className="col-span-full" />
            )}
          </div>

          {smsEnabled && (
            <div className="mt-4 flex gap-3">
              <Checkbox id="smsConsent" name="smsConsent" defaultChecked={values.smsConsent !== undefined} />
              <div className="text-ink-2">
                <label htmlFor="smsConsent">{consentLabel}</label>{" "}
                <Link
                  href="/texting-terms"
                  target="_blank"
                  className="font-medium whitespace-nowrap text-ink underline underline-offset-4 hover:no-underline"
                >
                  Texting terms<span className="sr-only"> (opens in a new tab)</span>
                </Link>
              </div>
            </div>
          )}

          {/* aria-disabled, not disabled, so the button keeps focus while the form is sent. */}
          <button
            type="submit"
            aria-disabled={isPending || undefined}
            className={`${buttonClass("primary")} mt-5 w-full cursor-pointer aria-disabled:cursor-default aria-disabled:opacity-70`}
          >
            {isPending ? "Sending…" : submitLabel}
          </button>
          <p className="mt-3 text-ink-2">
            Our{" "}
            <Link href="/privacy" target="_blank" className="font-medium text-ink underline underline-offset-4 hover:no-underline">
              privacy page<span className="sr-only"> (opens in a new tab)</span>
            </Link>{" "}
            explains how we use this.
          </p>
        </div>
      </div>
    </form>
  );
}
