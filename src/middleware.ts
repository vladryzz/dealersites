import { NextResponse, type NextRequest } from "next/server";
import { isPlatformHost, isPlatformPath, PLATFORM_PATH_HEADER } from "@/auth/platform";
import { hasOwnPolicy, hasStrictPolicy, strictPolicy } from "@/csp";
import { resolveDealer, type DealerConfig } from "@/dealers";
import { pausedPage } from "@/dealers/paused-page";
import { redirectTarget } from "@/dealers/redirect";
import { isPaused } from "@/dealers/website-state";

const CSP = "content-security-policy";

const notFound = () => new NextResponse("Not found", { status: 404 });

/** The tab's icon, which both kinds of host have. */
const isIcon = (pathname: string) => pathname === "/favicon.ico" || pathname === "/dealer-icon";

/** What a paused website still answers. Without its robots.txt, search engines would take the pause for a ban. */
const isOpenInPause = (pathname: string) => isIcon(pathname) || pathname === "/robots.txt";

/** For every page, form and route of a paused dealer. Search engines come back in a day, and nothing keeps the page. */
const paused = (dealer: DealerConfig) =>
  new NextResponse(pausedPage(dealer), {
    status: 503,
    headers: {
      "Content-Type": "text/html; charset=utf-8",
      "Retry-After": "86400",
      "Cache-Control": "no-store",
      // The page has its own styles, and the browser asks for the tab's icon. Nothing else.
      [CSP]: "default-src 'none'; style-src 'unsafe-inline'; img-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
    },
  });

/** Passes the request on with the headers our pages trust. Whatever the client sent in them is gone. */
function pass(request: NextRequest, trusted: Record<string, string> = {}) {
  const headers = new Headers(request.headers);
  headers.delete("x-dealer-slug");
  headers.delete(PLATFORM_PATH_HEADER);
  headers.delete(CSP);
  for (const [name, value] of Object.entries(trusted)) headers.set(name, value);
  const { pathname } = request.nextUrl;
  if (!hasStrictPolicy(pathname) || hasOwnPolicy(pathname)) return NextResponse.next({ request: { headers } });
  // Next reads the nonce from the request and puts it on its own scripts.
  const policy = strictPolicy(btoa(crypto.randomUUID()));
  headers.set(CSP, policy);
  return NextResponse.next({ request: { headers }, headers: { [CSP]: policy } });
}

const isForm = (pathname: string) => /^\/finance\/?$/.test(pathname);

function comesFromForm(request: NextRequest): boolean {
  try {
    return isForm(new URL(request.headers.get("referer") ?? "").pathname);
  } catch {
    return false; // none, or not an address
  }
}

/**
 * Whether the browser goes to the form, or from it to another page, without loading a new page. It would then keep the
 * policy of the page before: too loose for the form, and too strict for photos from other hosts. So it gets an answer
 * that makes it load a page of its own. Next hides its own headers from a middleware, so this goes by what browsers
 * say. The portal needs none of this: it is on a host of its own, so every way out of it loads a new page.
 */
const isSoftVisitAroundForm = (request: NextRequest) =>
  request.method === "GET" &&
  request.headers.get("sec-fetch-dest") === "empty" &&
  // The form itself asks for a new token there.
  !request.nextUrl.pathname.startsWith("/api/") &&
  (isForm(request.nextUrl.pathname) || comesFromForm(request));

export async function middleware(request: NextRequest) {
  const { pathname, search } = request.nextUrl;
  // The scheduler calls a host that is not a dealer domain; the route checks CRON_SECRET itself.
  // This is the only path exempt from host resolution.
  if (pathname.startsWith("/api/cron/")) return pass(request);

  const host = request.headers.get("host") ?? "";
  if (isPlatformHost(host)) {
    // The login sends whoever is signed in already to their start page.
    if (pathname === "/") return NextResponse.redirect(new URL("/login", request.url), 307);
    if (isIcon(pathname)) return pass(request);
    return isPlatformPath(pathname) ? pass(request, { [PLATFORM_PATH_HEADER]: pathname + search }) : notFound();
  }

  const dealer = resolveDealer(host);
  if (!dealer || isPlatformPath(pathname)) return notFound();

  // Before anything of the website, so that no page or form has to know. A soft visit gets this too, and as it is no
  // page data the browser loads the page itself.
  if (!isOpenInPause(pathname) && (await isPaused(dealer.slug, Date.now(), request.method === "POST"))) return paused(dealer);

  const target = redirectTarget(dealer, request.url);
  if (target) return NextResponse.redirect(target, 301);
  if (isSoftVisitAroundForm(request)) return new NextResponse("Load this page", { headers: { "Cache-Control": "no-store" } });
  return pass(request, { "x-dealer-slug": dealer.slug });
}

export const config = {
  // For the database, which says whether a website is paused.
  runtime: "nodejs",
  matcher: ["/((?!_next/static|_next/image).*)"],
};
