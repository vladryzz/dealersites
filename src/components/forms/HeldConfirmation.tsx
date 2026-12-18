import type { ReactNode, Ref } from "react";
import { telHref } from "@/dealers/format";
import { ConfirmationBox } from "./Confirmation";

/** For a held lead, which nobody may ever answer. It must not promise an answer. */
export function HeldConfirmation({ ref, text, phone, children }: { ref: Ref<HTMLDivElement>; text: string; phone: string; children?: ReactNode }) {
  return (
    <ConfirmationBox ref={ref} title={text}>
      <p className="mt-1 text-ink-2">
        For a quick answer, call us at{" "}
        <a href={telHref(phone)} className="font-medium whitespace-nowrap text-ink tabular-nums underline underline-offset-4 hover:no-underline">
          {phone}
        </a>
        .
      </p>
      {children}
    </ConfirmationBox>
  );
}
