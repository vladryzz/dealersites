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

/** Says that an email is on its way. */
export function Confirmation({ ref, text, email, children }: {
  ref: Ref<HTMLDivElement>;
  /** Ends right before the email address. */
  text: string;
  email: string;
  children?: ReactNode;
}) {
  const [mailbox, host] = email.split(/(?<=@)/);
  return (
    <ConfirmationBox
      ref={ref}
      title={
        <>
          {text} {mailbox}
          {/* A long address breaks after the @ rather than anywhere. */}
          <wbr />
          {host}.
        </>
      }
    >
      {children}
    </ConfirmationBox>
  );
}
