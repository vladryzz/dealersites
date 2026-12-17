import type { StoredRow } from "@/inventory/import";
import { oneLine } from "@/leads/details";

/** "Line 5: invalid year (2019 Chevrolet Express 2500, 1GCWGAFP0K1200001)" */
export function skippedText({ line, reason, vin, car }: StoredRow): string {
  const which = [car, vin].flatMap((text) => (text ? [oneLine(text)] : [])).join(", ");
  return `Line ${line}: ${reason}${which && ` (${which})`}`;
}
