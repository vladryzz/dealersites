import { Phone } from "lucide-react";
import type { DealerConfig } from "@/dealers";
import { telHref } from "@/dealers/format";

const STYLES = {
  primary: "bg-accent text-accent-ink hover:opacity-90",
  quiet: "border border-line bg-surface text-ink hover:bg-well",
};

export function CallButton({
  dealer,
  variant,
  className = "",
}: {
  dealer: DealerConfig;
  variant: keyof typeof STYLES;
  className?: string;
}) {
  return (
    <a
      href={telHref(dealer.phone)}
      className={`inline-flex h-12 items-center justify-center gap-2.5 rounded-[10px] px-5 font-semibold tabular-nums transition active:scale-[.98] ${STYLES[variant]} ${className}`}
    >
      <Phone aria-hidden className="size-4.5" strokeWidth={1.5} />
      Call {dealer.phone}
    </a>
  );
}
