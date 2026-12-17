import type { DealerConfig } from "./schema";

/** Next takes a slash at the end away from every address. */
const withoutSlash = (path: string) => path.replace(/\/+$/, "") || "/";

/** Links to an old site come with and without a slash at the end, and in any mix of upper and lower case. */
const normalize = (path: string) => withoutSlash(path).toLowerCase();

/** Where an address of the dealer's old site leads now, or null if it isn't one. Anything after "?" is ignored. */
export function redirectTarget({ redirects }: DealerConfig, url: string): URL | null {
  const { pathname } = new URL(url);
  const asked = normalize(pathname);
  const target = Object.entries(redirects).find(([path]) => normalize(path) === asked)?.[1];
  if (!target) return null;
  const to = new URL(target, url);
  to.pathname = withoutSlash(to.pathname);
  // "/About" to "/about" also matches "/about" itself, which is where it should stay.
  return to.pathname === pathname ? null : to;
}

/** The first old address that is there twice with other letters or slashes, or null. Only one of the two would count. */
export function listedTwice(redirects: Record<string, string>): string | null {
  const seen = new Set<string>();
  return Object.keys(redirects).find((path) => seen.size === seen.add(normalize(path)).size) ?? null;
}

/** The first old address that would send a visitor round in a circle, or null. One that leads to itself stays where it is. */
export function circleIn(redirects: Record<string, string>): string | null {
  const next = new Map(Object.entries(redirects).map(([path, target]) => [normalize(path), normalize(target.replace(/[?#].*$/, ""))]));
  for (const path of Object.keys(redirects)) {
    const seen = new Set<string>();
    let at = normalize(path);
    for (let to = next.get(at); to !== undefined && to !== at; to = next.get(at)) {
      if (seen.has(at)) return path;
      seen.add(at);
      at = to;
    }
  }
  return null;
}
