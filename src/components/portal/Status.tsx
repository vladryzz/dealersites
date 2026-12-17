import { Check, CircleAlert, Clock, Minus, Pause, type LucideIcon } from "lucide-react";
import type { WebsiteState } from "@/generated/prisma/client";
import type { StepTone } from "@/portal/status";

const LOOKS: Record<StepTone, { icon: LucideIcon; className: string }> = {
  done: { icon: Check, className: "text-ink-2" },
  waiting: { icon: Clock, className: "text-ink-2" },
  late: { icon: Clock, className: "lg:-my-0.5 rounded-md bg-warn/10 px-2 py-0.5 font-medium text-warn" },
  held: { icon: Pause, className: "lg:-my-0.5 rounded-md bg-warn/10 px-2 py-0.5 font-medium text-warn" },
  none: { icon: Minus, className: "text-ink-2" },
  failed: { icon: CircleAlert, className: "lg:-my-0.5 rounded-md bg-bad/10 px-2 py-0.5 font-medium text-bad" },
};

/** A state in an icon and words, so never by color alone. What went well stays quiet. */
export function Status({ tone, label }: { tone: StepTone; label: string }) {
  const { icon: Icon, className } = LOOKS[tone];
  return (
    <span className={`inline-flex items-baseline gap-1.5 whitespace-nowrap tabular-nums ${className}`}>
      <Icon aria-hidden className="size-4 shrink-0 self-center" strokeWidth={1.5} />
      {label}
    </span>
  );
}

const WEBSITE: Record<WebsiteState, { tone: StepTone; label: string }> = {
  ACTIVE: { tone: "done", label: "Active" },
  PAYMENT_DUE: { tone: "late", label: "Payment due" },
  PAUSED: { tone: "held", label: "Paused" },
};

/** For the owner only: the state of a dealer's website, or that we can't tell. */
export const WebsiteStatus = ({ state }: { state: WebsiteState | null }) => <Status {...(state ? WEBSITE[state] : { tone: "none", label: "Not known" })} />;
