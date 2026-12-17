import type { DealerConfig } from "./schema";

/** Links to an old site come with and without a slash at the end, and in any mix of upper and lower case. */
const normalize = (path: string) => path.toLowerCase().replace(/\/+$/, "") || "/";

/** Where an address of the dealer's old site leads now, or null if it isn't one. Anything after "?" is ignored. */
export function redirectTarget({ redirects }: DealerConfig, url: string): URL | null {
  const { pathname } = new URL(url);
  const asked = normalize(pathname);
  const target = Object.entries(redirects).find(([path]) => normalize(path) === asked)?.[1];
  if (!target) return null;
  const to = new URL(target, url);
  // "/About" to "/about" also matches "/about" itself, which is where it should stay.
  return to.origin === new URL(url).origin && to.pathname === pathname ? null : to;
}
