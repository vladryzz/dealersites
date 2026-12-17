"use client";

import { useActionState, useEffect, useRef, useState, type ReactNode } from "react";
import { buttonClass } from "../button";
import { SubmitButton } from "./SubmitButton";

/** Unless there is a problem, the page is shown anew, or another one. */
export type ConfirmState = { problem?: string };

const UNSENT: ConfirmState = {};

/**
 * useActionState for such an action. `onResult` hears after each time whether it worked, if the button is still there
 * then. It has to stay the same function.
 */
export function useConfirmState(action: (previous: ConfirmState) => Promise<ConfirmState>, onResult?: (hasWorked: boolean) => void) {
  const [state, run] = useActionState(action, UNSENT);
  useEffect(() => {
    if (state !== UNSENT) onResult?.(!state.problem);
  }, [state, onResult]);
  return [state, run] as const;
}

/** A button for something that can't be undone, or that hurts while it lasts. It first says what will happen, and only the second button does it. */
export function Confirm({ action, label, title, children, yes, busy, no, onResult }: {
  action: (previous: ConfirmState) => Promise<ConfirmState>;
  label: string;
  title: string;
  children: ReactNode;
  yes: string;
  busy: string;
  no: string;
  onResult?: (hasWorked: boolean) => void;
}) {
  const [isAsking, setIsAsking] = useState(false);
  const [state, run] = useConfirmState(action, onResult);
  const heading = useRef<HTMLHeadingElement>(null);
  const opener = useRef<HTMLButtonElement>(null);
  const wasAsking = useRef(false);
  useEffect(() => {
    if (isAsking) heading.current?.focus();
    // After "no", the button that was pressed is gone, and the keyboard would start at the top of the page again.
    else if (wasAsking.current) opener.current?.focus();
    wasAsking.current = isAsking;
  }, [isAsking]);
  if (!isAsking) {
    return (
      <button ref={opener} type="button" onClick={() => setIsAsking(true)} className={`${buttonClass("quiet")} cursor-pointer max-sm:w-full`}>
        {label}
      </button>
    );
  }
  return (
    <div className="step-in w-full max-w-2xl rounded-xl border border-line bg-surface p-5 sm:p-6">
      <h3 ref={heading} tabIndex={-1} className="font-semibold outline-none">{title}</h3>
      <div className="mt-2 space-y-2 text-pretty text-ink-2">{children}</div>
      <div role="alert">{state.problem && <p className="mt-3 text-bad">{state.problem}</p>}</div>
      <form action={run} className="mt-4 flex flex-wrap gap-3">
        <SubmitButton busy={busy} variant="danger" className="max-sm:w-full">{yes}</SubmitButton>
        <button type="button" onClick={() => setIsAsking(false)} className={`${buttonClass("quiet")} cursor-pointer max-sm:w-full`}>{no}</button>
      </form>
    </div>
  );
}
