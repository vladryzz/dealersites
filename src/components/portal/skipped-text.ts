import type { StoredRow } from "@/inventory/import";
import { oneLine } from "@/leads/details";

/** "Line 5: invalid year (2019 Chevrolet Express 2500, 1GCWGAFP0K1200001)" */
export function skippedText({ line, reason, vin, car }: StoredRow): string {
  const which = [car, vin].flatMap((text) => (text ? [oneLine(text)] : [])).join(", ");
  return `Line ${line}: ${reason}${which && ` (${which})`}`;
}

/** Cars that aren't in the file but stay listed, as a skipped row may be about them. */
export const waitingText = (count: number): string =>
  `${count === 1 ? "1 car" : `${count.toLocaleString("en-US")} cars`} that the file doesn't have ${count === 1 ? "stays" : "stay"} listed without a price for up to 48 hours, because a skipped row may be ${count === 1 ? "its own" : "theirs"}.`;
