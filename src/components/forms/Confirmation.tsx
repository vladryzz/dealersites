import { Check } from "lucide-react";
import type { ReactNode, Ref } from "react";

type BoxProps = { ref: Ref<HTMLDivElement>; title: ReactNode; children?: ReactNode };

/** Takes a form's place once it is sent. The caller moves focus here, which also has it read out. */
export function ConfirmationBox({ ref, title, children }: BoxProps) {
  return (
    <div ref={ref} tabIndex={-1} className="confirm-in rounded-lg bg-well p-5 outline-none">
      <span className="flex size-10 items-center justify-center rounded-full bg-ink text-bg">
        <Check aria-hidden className="size-5" strokeWidth={2} />
      </span>
      <p className="mt-4 text-lg font-semibold tracking-tight wrap-anywhere">{title}</p>
      {children}
    </div>
  );
}

/** For a form that is on its way to DealerCenter, which answers. It promises no email of ours. */
export function Confirmation({ ref, text, children }: { ref: Ref<HTMLDivElement>; text: string; children?: ReactNode }) {
  return (
    <ConfirmationBox ref={ref} title={text}>
      <p className="mt-1 text-ink-2">Someone from the dealership will get back to you.</p>
      {children}
    </ConfirmationBox>
  );
}
