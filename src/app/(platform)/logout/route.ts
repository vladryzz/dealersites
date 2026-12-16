import { isSameOrigin } from "@/auth/platform";
import { logout } from "@/auth/session";

/**
 * A plain form posts here, so the browser loads a new page and forgets everything the old one held.
 * The origin check keeps other sites from signing people out.
 */
export async function POST(request: Request) {
  if (!isSameOrigin(request)) return new Response("Forbidden", { status: 403 });
  await logout();
  return new Response(null, { status: 303, headers: { Location: "/login", "Cache-Control": "no-store" } });
}
