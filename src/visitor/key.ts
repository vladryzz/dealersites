import { createHmac } from "node:crypto";
import { hasSecret, secretFor } from "@/auth/secret";
import { networks, visitorAddress } from "./address";

/**
 * Stands for the visitor's address where leads are counted. Without the secret nobody can compute it from
 * an address, and it differs from dealer to dealer. Null if there is no address or no secret.
 */
export async function visitorKey(dealerSlug: string): Promise<string | null> {
  const address = await visitorAddress();
  if (address === null || !hasSecret()) return null;
  return createHmac("sha256", secretFor("form-visitor")).update(`${dealerSlug}:${networks(address).visitor}`).digest("hex");
}
