// What the pages with credit applications may load and run, and where they may send anything: the form, and the portal
// with its login. The middleware sends it with each page, because the nonce has to be a new one every time.

/** Only for these. Every other page has the short policy of next.config.ts. */
export const hasStrictPolicy = (pathname: string) => /^\/(?:finance|portal|admin|login)(?:\/|$)/.test(pathname);

/** An ID scan is a stranger's file. It has a stricter policy of its own (credit/scan-headers.ts), which must not be replaced. */
export const hasOwnPolicy = (pathname: string) => /^\/portal\/leads\/[^/]+\/id-scan\/?$/.test(pathname);

/** For next.config.ts: every path that the function above is false for, so that no page gets two policies. */
export const OTHER_PATHS = "/:path((?!(?:finance|portal|admin|login)(?:/|$)).*)";

export function strictPolicy(nonce: string, pathname: string): string {
  const isDevelopment = process.env.NODE_ENV === "development";
  // From the form people go on to pages with photos, which come from wherever DealerCenter keeps them.
  const photos = pathname.startsWith("/finance") ? " https:" : "";
  return [
    "default-src 'self'",
    // Scripts with the nonce may load the app's other files. Nothing else runs, whatever got into the page.
    `script-src 'self' 'nonce-${nonce}' 'strict-dynamic'${isDevelopment ? " 'unsafe-eval'" : ""}`,
    // React and Next write styles into the page. A style can't read or send what is typed.
    "style-src 'self' 'unsafe-inline'",
    `img-src 'self' data: blob:${photos}`,
    "font-src 'self'",
    "connect-src 'self'",
    "form-action 'self'",
    "base-uri 'none'",
    "object-src 'none'",
    "frame-ancestors 'none'",
  ].join("; ");
}
