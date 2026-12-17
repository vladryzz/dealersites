import { ImageResponse } from "next/og";
import { currentDealer } from "@/dealers";
import { SHARE_PICTURE } from "@/dealers/share";

/** White on black, like a sign: the dealer's name, what they do, and where. */
export async function GET() {
  const { name, address, phone } = await currentDealer();
  return new ImageResponse(
    (
      <div
        style={{
          width: "100%",
          height: "100%",
          display: "flex",
          flexDirection: "column",
          justifyContent: "space-between",
          padding: 80,
          background: "#0a0a0a",
          color: "#ffffff",
          letterSpacing: "-0.03em",
        }}
      >
        <div style={{ display: "block", lineClamp: 3, fontSize: name.length > 45 ? 72 : name.length > 22 ? 92 : 124, lineHeight: 1.05 }}>
          {name}
        </div>
        <div style={{ display: "flex", flexDirection: "column", fontSize: 40, lineHeight: 1.4, letterSpacing: "-0.01em" }}>
          <div>{`Used cars in ${address.city}, ${address.state}`}</div>
          <div style={{ color: "#b3b3b3" }}>{`${address.street}  ·  ${phone}`}</div>
        </div>
      </div>
    ),
    { width: SHARE_PICTURE.width, height: SHARE_PICTURE.height, headers: { "Cache-Control": "public, max-age=86400" } },
  );
}
