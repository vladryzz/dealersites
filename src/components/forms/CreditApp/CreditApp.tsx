"use client";

import { type FormEvent, type ReactNode, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { authorizationText, CREDIT_STEPS, type CreditStep, dealerToday, parseStep } from "@/credit/schema";
import { submitCreditApp } from "@/credit/submit";
import { buttonClass } from "../../button";
import { Confirmation } from "../Confirmation";
import { HeldConfirmation } from "../HeldConfirmation";
import { HiddenField } from "../HiddenField";
import { KeepPhoneWhole } from "../KeepPhoneWhole";
import { useFormToken } from "../useFormToken";
import { type Draft, EMPTY_DRAFT, isUntouched, stepOfField, type TextName, tidy, tidyAll, toInput } from "./draft";
import { prepareScan } from "./prepare-scan";
import { ReviewStep } from "./ReviewStep";
import { CreditCheckStep, HomeStep, IdStep, WorkStep, YouStep } from "./steps";
import { useLeaveWarning } from "./useLeaveWarning";

const TITLES: Record<CreditStep, string> = {
  you: "About you",
  home: "Your home",
  id: "Your ID",
  work: "Your work",
  credit: "Credit check",
  review: "Review and send",
};

/** Only three of the dealer's details: the rest of the config must not reach the browser. */
type Props = {
  dealerName: string;
  phone: string;
  timeZone: string;
  /** The car whose page led here. */
  car?: { id: string; title: string };
};

const noUpdates = () => () => {};

/**
 * The form exists only once JavaScript runs, so a browser can never send these details by itself.
 * Until then, `fallback` shows how to reach the dealer.
 */
export function CreditApp({ fallback, formToken, ...props }: Props & { formToken: string; fallback: ReactNode }) {
  const isRunning = useSyncExternalStore(noUpdates, () => true, () => false);
  const [visit, setVisit] = useState(1);
  const tokenToSend = useFormToken(formToken);
  // A page that comes back from the browser's memory must not show an application, or that one was
  // sent, to the next person. A new key makes React start over with an empty form.
  useEffect(() => {
    const onPageShow = (event: PageTransitionEvent) => {
      if (event.persisted) setVisit((current) => current + 1);
    };
    window.addEventListener("pageshow", onPageShow);
    return () => window.removeEventListener("pageshow", onPageShow);
  }, []);
  return isRunning ? <CreditAppForm key={visit} {...props} tokenToSend={tokenToSend} /> : fallback;
}

function CreditAppForm({ dealerName, phone, timeZone, car, tokenToSend }: Props & { tokenToSend: () => Promise<string> }) {
  const [draft, setDraft] = useState<Draft>(EMPTY_DRAFT);
  const [idempotencyKey, setIdempotencyKey] = useState(() => crypto.randomUUID());
  const [step, setStep] = useState<CreditStep>("you");
  const [errors, setErrors] = useState<Record<string, string>>({});
  /** Came from the review with Edit, and goes back there. */
  const [isEditing, setIsEditing] = useState(false);
  const [isSending, setIsSending] = useState(false);
  const [sent, setSent] = useState<{ firstName: string; email: string; held: boolean }>();
  const isBusy = useRef(false);
  /** Counts the chosen scans, so a slow one can't replace a newer one. */
  const scanTurn = useRef(0);
  const form = useRef<HTMLFormElement>(null);
  const confirmation = useRef<HTMLDivElement>(null);
  /** What gets focus after the next render. */
  const focusNext = useRef<"heading" | "problem" | null>(null);

  const index = CREDIT_STEPS.indexOf(step);
  const authorization = authorizationText(dealerName);
  useLeaveWarning(!sent && !isUntouched(draft));

  // Moving focus also makes screen readers read what is new.
  useEffect(() => {
    if (sent) confirmation.current?.focus();
  }, [sent]);
  useEffect(() => {
    const next = focusNext.current;
    focusNext.current = null;
    if (!next || !form.current) return;
    if (next === "heading") {
      form.current.querySelector("h2")?.focus({ preventScroll: true });
      // On phones the page above the form is longer on the first step than on the others.
      const { top } = form.current.getBoundingClientRect();
      if (top < 0 || top > window.innerHeight / 2) form.current.scrollIntoView();
      return;
    }
    const invalid = form.current.querySelector<HTMLElement>('[aria-invalid="true"]');
    const target = invalid?.matches("fieldset") ? invalid.querySelector("input") : invalid;
    (target ?? form.current.querySelector<HTMLElement>("[data-form-error]"))?.focus();
  }, [step, errors]);

  /** A field that changes loses its error. It is checked again on the way to the next step. */
  function change(values: Partial<Draft>) {
    setDraft((current) => ({ ...current, ...values }));
    const fixed = Object.keys(values).map((name) => (name === "agreed" ? "authorization" : name));
    if (fixed.some((name) => errors[name])) {
      setErrors((current) => Object.fromEntries(Object.entries(current).filter(([name]) => !fixed.includes(name))));
    }
  }

  function tidyUp(name: TextName) {
    setDraft((current) => ({ ...current, [name]: tidy(name, current[name]) }));
  }

  function goTo(next: CreditStep, editing = false) {
    focusNext.current = "heading";
    setErrors({});
    setStep(next);
    setIsEditing(editing);
  }

  function showProblems(problems: Record<string, string>, at: CreditStep) {
    focusNext.current = "problem";
    setErrors(problems);
    if (at !== step) setIsEditing(true);
    setStep(at);
  }

  async function chooseScan(chosen: File) {
    const turn = ++scanTurn.current;
    change({ scan: "preparing" });
    setErrors((current) => ({ ...current, idScan: "" }));
    const ready = await prepareScan(chosen);
    if (turn !== scanTurn.current) return;
    if (ready instanceof File) return change({ scan: ready });
    change({ scan: null });
    focusNext.current = "problem";
    setErrors((current) => ({ ...current, idScan: ready.error }));
  }
  function removeScan() {
    scanTurn.current++;
    change({ scan: null });
    focusNext.current = null;
    setErrors((current) => ({ ...current, idScan: "" }));
    document.getElementById("idScan")?.focus();
  }

  /** The first of these steps that has problems. */
  function findProblems(input: Parameters<typeof parseStep>[1], steps: CreditStep[]) {
    const rules = { today: dealerToday(timeZone), authorization };
    for (const at of steps) {
      const problems: Record<string, string> = parseStep(at, input, rules).errors;
      if (at === "id" && draft.scan === "preparing") problems.idScan = "Your photo is still being prepared. Please try again in a moment.";
      if (Object.keys(problems).length > 0) return { problems, at };
    }
    return null;
  }

  function onSubmit(event: FormEvent) {
    event.preventDefault();
    if (step === "review") return void send(draft);
    const found = findProblems(toInput(draft, idempotencyKey, authorization), [step]);
    if (found) return showProblems(found.problems, step);
    setDraft(tidyAll); // a field that was left with Enter
    goTo(isEditing ? "review" : CREDIT_STEPS[index + 1]);
  }

  async function send(application: Draft) {
    if (isBusy.current) return; // a double click
    const input = toInput(application, idempotencyKey, authorization);
    const found = findProblems(input, CREDIT_STEPS);
    if (found) return showProblems(found.problems, found.at);

    isBusy.current = true;
    setIsSending(true);
    // The connection broke or the site was updated. The application may have been saved all the same;
    // sending it again unchanged does not save it twice.
    const unclear = { ok: false as const, errors: { form: `We could not confirm that this was sent. Please try again, or call us at ${phone}.` } };
    const website = new FormData(form.current!).get("website") as string;
    const result = await submitCreditApp({ ...input, vehicleId: car?.id, website, formToken: await tokenToSend() }).catch(() => unclear);
    isBusy.current = false;
    setIsSending(false);
    if (result.ok) {
      setSent({ firstName: input.firstName.trim(), email: input.email.trim().toLowerCase(), held: result.held });
      setDraft(EMPTY_DRAFT);
      return;
    }
    const { idempotencyKey: badKey, ...problems }: Record<string, string> = result.errors;
    if (badKey) {
      setIdempotencyKey(crypto.randomUUID());
      problems.form ??= badKey;
    }
    const fields = Object.keys(problems).map(stepOfField);
    showProblems(problems, CREDIT_STEPS.find((at) => fields.includes(at)) ?? "review");
  }

  if (sent) {
    return (
      <div data-credit-stage="sent" data-credit-held={sent.held || undefined}>
        {sent.held ? (
          <HeldConfirmation ref={confirmation} text={`Thanks, ${sent.firstName}. We received your application.`} phone={phone} />
        ) : (
          <Confirmation
            ref={confirmation}
            text={`Thanks, ${sent.firstName}. We received your application and we're sending a confirmation to`}
            email={sent.email}
          />
        )}
      </div>
    );
  }

  // Without a count: it would be read out again with every field that gets fixed.
  const hasFieldError = Object.keys(errors).some((name) => errors[name] && stepOfField(name) === step);
  const problem = errors.form ?? errors.scanUpload ?? (hasFieldError && "Please check the marked fields below.");
  const isIdEmpty = !draft.scan && !draft.noLicense && !draft.licenseNumber && !draft.licenseState && !draft.licenseExpires;
  const nextLabel = isEditing ? "Save and review" : step === "id" && isIdEmpty ? "Skip this step" : "Continue";
  const props = { draft, errors, change, tidyUp };
  return (
    // noValidate: our own checks give every problem the same look and wording.
    // The page around the form shows less once `data-credit-stage` says that the first step is done.
    <form
      ref={form}
      data-credit-stage={index === 0 ? "first" : "later"}
      method="post"
      onSubmit={onSubmit}
      noValidate
      className="scroll-mt-4"
    >
      <HiddenField />
      {car && <p className="mb-6 rounded-xl bg-well px-4 py-3 font-medium wrap-anywhere">For the {car.title}</p>}
      <p id="credit-progress" className="text-ink-2">
        Step {index + 1} of {CREDIT_STEPS.length}
      </p>
      <div aria-hidden className="mt-2 h-1 overflow-hidden rounded-full bg-well">
        <div
          className="h-full origin-left rounded-full bg-ink motion-safe:transition-transform motion-safe:duration-250 motion-safe:ease-out"
          style={{ transform: `scaleX(${(index + 1) / CREDIT_STEPS.length})` }}
        />
      </div>
      <h2 tabIndex={-1} aria-describedby="credit-progress" className="mt-6 text-2xl font-semibold tracking-tight outline-none">
        {TITLES[step]}
      </h2>

      <div role="alert">
        {problem && (
          <div data-form-error tabIndex={-1} className="mt-4 rounded-lg border border-bad px-3.5 py-3 text-bad outline-none">
            <p>
              <KeepPhoneWhole text={problem} phone={phone} />
            </p>
            {errors.scanUpload && <p>Send it again, or send it without the photo.</p>}
          </div>
        )}
      </div>

      <div key={step} className="step-in @container mt-5">
        {step === "you" && <YouStep {...props} />}
        {step === "home" && <HomeStep {...props} />}
        {step === "id" && <IdStep {...props} onChooseScan={chooseScan} onRemoveScan={removeScan} />}
        {step === "work" && <WorkStep {...props} />}
        {step === "credit" && <CreditCheckStep {...props} />}
        {step === "review" && (
          <ReviewStep {...props} isSending={isSending} authorization={authorization} titles={TITLES} onEdit={(at) => !isSending && goTo(at, true)} />
        )}
      </div>

      <div className="mt-6 flex flex-wrap gap-3">
        {index > 0 && !isEditing && (
          <button
            type="button"
            onClick={() => !isSending && goTo(CREDIT_STEPS[index - 1])}
            className={`${buttonClass("quiet")} cursor-pointer`}
          >
            Back
          </button>
        )}
        {/* aria-disabled, not disabled, so the button keeps focus while the form is sent. */}
        <button
          type="submit"
          aria-disabled={isSending || undefined}
          className={`${buttonClass("primary")} grow cursor-pointer aria-disabled:cursor-default aria-disabled:opacity-70`}
        >
          {isSending ? "Sending…" : step === "review" ? "Send application" : nextLabel}
        </button>
        {errors.scanUpload && step === "review" && !isSending && (
          <button
            type="button"
            onClick={() => {
              const withoutScan = { ...draft, scan: null };
              setDraft(withoutScan);
              void send(withoutScan);
            }}
            className={`${buttonClass("quiet")} w-full cursor-pointer`}
          >
            Send without the photo
          </button>
        )}
      </div>
    </form>
  );
}
