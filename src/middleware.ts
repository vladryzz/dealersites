import { NextResponse, type NextRequest } from "next/server";
import { isPlatformHost, isPlatformPath, PLATFORM_PATH_HEADER } from "@/auth/platform";
import { hasOwnPolicy, hasStrictPolicy, strictPolicy } from "@/csp";
import { resolveDealer } from "@/dealers";
import { redirectTarget } from "@/dealers/redirect";

const CSP = "content-security-policy";

const notFound = () => new NextResponse("Not found", { status: 404 });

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
  const policy = strictPolicy(btoa(crypto.randomUUID()), pathname);
  headers.set(CSP, policy);
  return NextResponse.next({ request: { headers }, headers: { [CSP]: policy } });
}

/**
 * Whether the browser asks for the form from another page without loading a new one. It would then keep that page's
 * policy, so it gets an answer that makes it load the form as a page of its own. Next hides its own headers from a
 * middleware, so this goes by what browsers say.
 */
const isSoftVisitToForm = (request: NextRequest) =>
  request.method === "GET" && request.headers.get("sec-fetch-dest") === "empty" && /^\/finance\/?$/.test(request.nextUrl.pathname);

export function middleware(request: NextRequest) {
  const { pathname, search } = request.nextUrl;
  // The scheduler calls a host that is not a dealer domain; the route checks CRON_SECRET itself.
  // This is the only path exempt from host resolution.
  if (pathname.startsWith("/api/cron/")) return pass(request);

  const host = request.headers.get("host") ?? "";
  if (isPlatformHost(host)) {
    // The login sends whoever is signed in already to their start page.
    if (pathname === "/") return NextResponse.redirect(new URL("/login", request.url), 307);
    return isPlatformPath(pathname) ? pass(request, { [PLATFORM_PATH_HEADER]: pathname + search }) : notFound();
  }

  const dealer = resolveDealer(host);
  if (!dealer || isPlatformPath(pathname)) return notFound();

  const target = redirectTarget(dealer, request.url);
  if (target) return NextResponse.redirect(target, 301);
  if (isSoftVisitToForm(request)) return new NextResponse("Load this page", { headers: { "Cache-Control": "no-store" } });
  return pass(request, { "x-dealer-slug": dealer.slug });
}

export const config = {
  matcher: ["/((?!_next/static|_next/image|favicon.ico).*)"],
};
