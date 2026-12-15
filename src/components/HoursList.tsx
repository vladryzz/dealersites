import type { DealerConfig } from "@/dealers";
import { groupHours } from "@/dealers/format";

export function HoursList({ dealer }: { dealer: DealerConfig }) {
  return (
    <dl>
      {groupHours(dealer.hours).map(({ days, hours }) => (
        <div key={days} className="flex justify-between gap-6 border-b border-line py-3 last:border-0">
          <dt className="text-ink-2">{days}</dt>
          <dd className="font-medium tabular-nums">{hours}</dd>
        </div>
      ))}
    </dl>
  );
}
