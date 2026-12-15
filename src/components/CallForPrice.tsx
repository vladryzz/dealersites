import type { DealerConfig } from "@/dealers";
import { telHref } from "@/dealers/format";

/** Stands in for the price when it is unknown. Sits above a card's stretched link, so it stays tappable. */
export function CallForPrice({ dealer, className = "" }: { dealer: DealerConfig; className?: string }) {
  return (
    <p className={className}>
      Call for price{" "}
      <a
        href={telHref(dealer.phone)}
        className="relative z-10 -my-2.5 inline-block py-2.5 whitespace-nowrap tabular-nums underline underline-offset-4"
      >
        {dealer.phone}
      </a>
    </p>
  );
}
