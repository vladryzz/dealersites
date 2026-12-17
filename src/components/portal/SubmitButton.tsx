"use client";

import type { ReactNode } from "react";
import { useFormStatus } from "react-dom";
import { buttonClass, type ButtonVariant } from "../button";

/** Sends its form once, and says so while it waits. */
export function SubmitButton({ children, busy, variant = "primary", className = "w-full" }: {
  children: ReactNode;
  /** The words while it waits. */
  busy: string;
  variant?: ButtonVariant;
  className?: string;
}) {
  const { pending } = useFormStatus();
  return (
    <button
      type="submit"
      aria-disabled={pending || undefined}
      onClick={(event) => pending && event.preventDefault()}
      className={`${buttonClass(variant)} cursor-pointer aria-disabled:cursor-default aria-disabled:opacity-70 ${className}`}
    >
      {pending ? busy : children}
    </button>
  );
}
