import { NextResponse, type NextRequest } from "next/server";
import { resolveDealer } from "@/dealers";

export function middleware(request: NextRequest) {
  const dealer = resolveDealer(request.headers.get("host") ?? "");
  if (!dealer) return new NextResponse("Not found", { status: 404 });

  const target = dealer.redirects[request.nextUrl.pathname];
  if (target) return NextResponse.redirect(new URL(target, request.url), 301);

  // Overwrites any x-dealer-slug the client sent, so a visitor can't pick a dealer.
  const requestHeaders = new Headers(request.headers);
  requestHeaders.set("x-dealer-slug", dealer.slug);
  return NextResponse.next({ request: { headers: requestHeaders } });
}

export const config = {
  matcher: ["/((?!_next/static|_next/image|favicon.ico).*)"],
};
