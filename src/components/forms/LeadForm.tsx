"use client";

import { Check } from "lucide-react";
import Link from "next/link";
import { type FormEvent, type MouseEvent, type ReactNode, useActionState, useEffect, useRef, useState } from "react";
import { telHref } from "@/dealers/format";
import { type LeadFormState, readLeadForm, START } from "@/leads/form";
import type { LeadInput } from "@/leads/schema";
import { submitLeadForm } from "@/leads/submit";
import { buttonClass } from "../button";
import { Field } from "./Field";

/** What every lead form needs from the page that shows it. */
export type LeadFormProps = {
  /** Only the number: the rest of the dealer's config must not reach the browser. */
  phone: string;
  /** Made by the server for this page view. */
  idempotencyKey: string;
  /** This page's path and the id of the section around the form. Without JavaScript the answer opens there. */
  returnTo: string;
};

type Props = LeadFormProps & {
  type: LeadInput["type"];
  /** A line above the fields. It leaves with them once the form is sent. */
  intro?: string;
  submitLabel: string;
  messageLabel: string;
  consentLabel: string;
  vehicleId?: string;
  /** Fields that come before the contact details. */
  children?: (state: LeadFormState) => ReactNode;
};

/**
 * Confirmations already shown, by key. When a visitor leaves and comes back, the browser reuses the
 * page and its key, and a new message under that key would be taken for a repeat. So the form comes
 * back as its confirmation, with the link for another message. Filled only in the browser.
 */
const sent = new Map<string, LeadFormState>();

/** The form, or its confirmation. "Send another message" starts over with a new key. */
export function LeadForm(props: Props) {
  const [idempotencyKey, setIdempotencyKey] = useState(props.idempotencyKey);
  const [round, setRound] = useState(0);
  return (
    <LeadFormRound
      key={round}
      {...props}
      idempotencyKey={idempotencyKey}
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
  idempotencyKey,
  returnTo,
  type,
  intro,
  submitLabel,
  messageLabel,
  consentLabel,
  vehicleId,
  children,
  isRestart,
  onRestart,
}: Props & { isRestart: boolean; onRestart: () => void }) {
  // Without JavaScript the browser posts the form to `action` and the page comes back with this state.
  const [postedState, action, isPosting] = useActionState(submitLeadForm, START, returnTo);
  // With JavaScript, `send` handles the submit, so a lost connection can't wipe what was typed.
  const [sentState, setSentState] = useState(() => sent.get(idempotencyKey));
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
    let next: LeadFormState;
    try {
      next = await submitLeadForm(START, data);
    } catch {
      // Offline, or the site was updated since this page loaded.
      const error = `That did not go through. Please try again, or call us at ${phone}.`;
      next = { status: "invalid", errors: { form: error }, values: readLeadForm(data).values, idempotencyKey: key };
    }
    if (next.status === "sent") sent.set(idempotencyKey, next);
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

  if (state.status === "sent") {
    const [mailbox, host] = state.email.split(/(?<=@)/);
    return (
      <div ref={confirmation} tabIndex={-1} className="confirm-in mt-5 rounded-lg bg-well p-5 outline-none">
        <span className="flex size-10 items-center justify-center rounded-full bg-ink text-bg">
          <Check aria-hidden className="size-5" strokeWidth={2} />
        </span>
        <p className="mt-4 text-lg font-semibold tracking-tight wrap-anywhere">
          Thanks, {state.firstName}. We&apos;re sending a reply to {mailbox}
          {/* A long address breaks after the @ rather than anywhere. */}
          <wbr />
          {host}.
        </p>
        <p className="mt-2 text-ink-2">
          Need an answer now? Call <PhoneLink phone={phone} />.
        </p>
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
      </div>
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
      {intro && <p className="mt-1 text-ink-2">{intro}</p>}
      <input type="hidden" name="type" value={type} />
      <input type="hidden" name="idempotencyKey" value={key} />
      {vehicleId && <input type="hidden" name="vehicleId" value={vehicleId} />}
      {/* Honeypot. Not displayed, so people, screen readers and autofill pass it by; bots fill it in. */}
      <div hidden>
        <label htmlFor="website">Leave this empty</label>
        <input id="website" name="website" type="text" tabIndex={-1} autoComplete="off" data-1p-ignore data-lpignore="true" />
      </div>

      <div role="alert" className="mt-5">
        {problem && (
          <p data-form-error tabIndex={-1} className="mb-5 rounded-lg border border-bad px-3.5 py-3 text-bad outline-none">
            {problem}
          </p>
        )}
      </div>

      {children?.(state)}
      <div className="grid gap-x-4 gap-y-4 sm:grid-cols-2">
        <Field name="firstName" label="First name" autoComplete="given-name" state={state} />
        <Field name="lastName" label="Last name" autoComplete="family-name" state={state} />
        <Field name="email" label="Email" type="email" autoComplete="email" state={state} className="sm:col-span-2" />
        <Field name="phone" label="Phone" type="tel" autoComplete="tel" optional state={state} className="sm:col-span-2" />
        <Field name="message" label={messageLabel} multiline optional state={state} className="sm:col-span-2" />
      </div>

      <div className="mt-4 flex gap-3">
        <div className="relative mt-0.5 size-5 shrink-0">
          <input
            id="smsConsent"
            name="smsConsent"
            type="checkbox"
            defaultChecked={values.smsConsent !== undefined}
            className="peer block size-5 cursor-pointer appearance-none rounded-md border border-line-strong bg-surface transition-colors checked:border-ink checked:bg-ink hover:border-ink"
          />
          <Check
            aria-hidden
            className="pointer-events-none absolute inset-0.5 size-4 text-bg opacity-0 peer-checked:opacity-100"
            strokeWidth={2.5}
          />
        </div>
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
    </form>
  );
}

function PhoneLink({ phone }: { phone: string }) {
  return (
    <a
      href={telHref(phone)}
      className="font-medium whitespace-nowrap text-ink tabular-nums underline underline-offset-4 hover:no-underline"
    >
      {phone}
    </a>
  );
}
