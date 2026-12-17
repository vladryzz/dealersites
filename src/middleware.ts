import { NextResponse, type NextRequest } from "next/server";
import { isPlatformHost, isPlatformPath, PLATFORM_PATH_HEADER } from "@/auth/platform";
import { resolveDealer } from "@/dealers";
import { redirectTarget } from "@/dealers/redirect";

const notFound = () => new NextResponse("Not found", { status: 404 });

/** The tab's icon, which both kinds of host have. */
const isIcon = (pathname: string) => pathname === "/favicon.ico" || pathname === "/dealer-icon";

/** Passes the request on with the headers our pages trust. Whatever the client sent in them is gone. */
function pass(request: NextRequest, trusted: Record<string, string> = {}) {
  const headers = new Headers(request.headers);
  headers.delete("x-dealer-slug");
  headers.delete(PLATFORM_PATH_HEADER);
  for (const [name, value] of Object.entries(trusted)) headers.set(name, value);
  return NextResponse.next({ request: { headers } });
}

export function middleware(request: NextRequest) {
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

  const target = redirectTarget(dealer, request.url);
  if (target) return NextResponse.redirect(target, 301);
  return pass(request, { "x-dealer-slug": dealer.slug });
}

export const config = {
  matcher: ["/((?!_next/static|_next/image).*)"],
};
