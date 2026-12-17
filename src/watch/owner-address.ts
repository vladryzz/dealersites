import { createHash } from "node:crypto";
import { isEmailAddress } from "@/leads/email";

/** Where the owner is alerted: OWNER_ALERT_EMAIL, one address or several with commas. Those that can't be one are left out. */
export const ownerAddresses = (): string[] =>
  (process.env.OWNER_ALERT_EMAIL ?? "").split(",").map((address) => address.trim()).filter(isEmailAddress);

/** Four characters that show whether the addresses have changed, but not what they are. Upper case and the order play no part. */
export const ownerAddressMark = (): string =>
  createHash("sha256").update(ownerAddresses().map((address) => address.toLowerCase()).sort().join()).digest("hex").slice(0, 4);
