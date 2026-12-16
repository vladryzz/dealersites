import { currentDealer } from "@/dealers";
import { formToken } from "@/leads/bot-check";

export const dynamic = "force-dynamic";

/** A new token for a page that comes back or stayed open for long. A plain route, because the browser can give up on it. */
export async function GET() {
  const { slug } = await currentDealer();
  return new Response(formToken(slug), { headers: { "Content-Type": "text/plain", "Cache-Control": "no-store" } });
}
