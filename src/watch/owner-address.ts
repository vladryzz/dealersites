import { isEmailAddress } from "@/leads/email";

/** Where the owner is alerted: OWNER_ALERT_EMAIL, one address or several with commas. Those that can't be one are left out. */
export const ownerAddresses = (): string[] =>
  (process.env.OWNER_ALERT_EMAIL ?? "").split(",").map((address) => address.trim()).filter(isEmailAddress);
