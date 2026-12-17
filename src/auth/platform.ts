import { hostName } from "@/dealers/host";

// The platform host is where dealers sign in: app.<PLATFORM_SENDING_DOMAIN>. The middleware uses this
// file too, so it must not import anything that needs Node.

/** Only in development and in the e2e run, which counts as production like `next start` does. */
const LOCAL_HOST = "app.localhost";
const isLocalAllowed = () =>
  !process.env.VERCEL && (process.env.NODE_ENV !== "production" || process.env.E2E_BUILD === "1");

/** Null if the platform's domain isn't set. */
export function platformHost(): string | null {
  const domain = process.env.PLATFORM_SENDING_DOMAIN;
  return domain ? `app.${domain}`.toLowerCase() : null;
}

export function isPlatformHost(host: string): boolean {
  const name = hostName(host);
  return name !== "" && (name === platformHost() || (name === LOCAL_HOST && isLocalAllowed()));
}

/** The paths that exist only on the platform host. Nothing else exists there. */
export const isPlatformPath = (pathname: string) => /^\/(?:login|logout|portal|admin|api\/health|api\/webhooks)(?:\/|$)/.test(pathname);

/**
 * Set by the middleware on the platform host only, and removed from every other request: the path and
 * query that was asked for. Without it nobody counts as signed in, whatever cookie they send.
 */
export const PLATFORM_PATH_HEADER = "x-platform-path";

/** For routes that anybody can call: whether the middleware let this one through on the platform host. */
export const isPlatformRequest = (request: Request) => request.headers.has(PLATFORM_PATH_HEADER);

/** A POST from one of our own pages. Browsers always send `Origin` with a POST. */
export function isSameOrigin(request: Request): boolean {
  const origin = request.headers.get("origin");
  try {
    return origin !== null && new URL(origin).host === request.headers.get("host");
  } catch {
    return false;
  }
}
