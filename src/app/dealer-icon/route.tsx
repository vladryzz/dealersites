import { ImageResponse } from "next/og";
import { siteDealer } from "@/dealers";
import { initials } from "@/dealers/format";

const SIZE = 192;

/** The browser tab's icon: the dealer's initials, or the portal's on the platform host. Also served as /favicon.ico. */
export async function GET() {
  const dealer = await siteDealer();
  return new ImageResponse(
    (
      <div
        style={{
          width: "100%", height: "100%", display: "flex", alignItems: "center", justifyContent: "center",
          background: "#1b1916", color: "#ffffff", fontSize: 104, letterSpacing: -4, borderRadius: 40,
        }}
      >
        {initials(dealer?.name ?? "Dealer portal")}
      </div>
    ),
    { width: SIZE, height: SIZE, headers: { "Cache-Control": "public, max-age=86400" } },
  );
}
