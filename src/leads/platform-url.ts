import { platformHost } from "@/auth/platform";

/** A page of the portal or the owner's pages, which ask for the login first. Null if the platform's domain isn't set. */
export function platformUrl(path: `/${string}`): string | null {
  const host = platformHost();
  return host && `https://${host}${path}`;
}
