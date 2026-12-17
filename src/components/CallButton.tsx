import { Phone } from "lucide-react";
import type { DealerConfig } from "@/dealers";
import { telHref } from "@/dealers/format";
import { buttonClass, type ButtonVariant } from "./button";

export function CallButton({
  dealer,
  variant,
  shortOnPhones = false,
  className = "",
}: {
  dealer: Pick<DealerConfig, "phone">;
  variant: ButtonVariant;
  /** Shows just "Call" on phones, for rows where the full number does not fit. */
  shortOnPhones?: boolean;
  className?: string;
}) {
  return (
    <a
      href={telHref(dealer.phone)}
      className={`${buttonClass(variant)} gap-2.5 tabular-nums ${className}`}
    >
      <Phone aria-hidden className="size-4.5" strokeWidth={1.5} />
      <span>
        Call<span className={shortOnPhones ? "max-sm:sr-only" : ""}> {dealer.phone}</span>
      </span>
    </a>
  );
}
