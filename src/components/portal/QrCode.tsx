import { encode } from "uqr";

/** Dark on white in both themes and with the 4 modules of white around it that the standard asks for, or phones can't read it. */
export function QrCode({ text }: { text: string }) {
  const { data, size } = encode(text, { ecc: "M", border: 4 });
  const path = data.flatMap((row, y) => row.flatMap((isDark, x) => (isDark ? `M${x} ${y}h1v1h-1z` : []))).join("");
  return (
    <svg viewBox={`0 0 ${size} ${size}`} role="img" aria-label="QR code for your authenticator app" shapeRendering="crispEdges" className="size-48 rounded-lg border border-line bg-white">
      <path d={path} fill="#0a0a0a" />
    </svg>
  );
}
