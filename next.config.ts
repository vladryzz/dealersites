import type { NextConfig } from "next";
import { SCAN_HEADERS } from "./src/credit/scan-headers";
import { OTHER_PATHS } from "./src/csp";

// The e2e run builds into its own folder, so it never disturbs a running `pnpm dev`.
const isE2e = process.env.E2E_BUILD === "1";

/** For every page and file. No page is ever shown in a frame, and other sites learn only our domain. */
const SECURITY_HEADERS = [
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "X-Frame-Options", value: "DENY" },
  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
  ...(process.env.NODE_ENV === "production"
    ? [{ key: "Strict-Transport-Security", value: "max-age=31536000" }]
    : []),
];

const NEVER_STORED = { key: "Cache-Control", value: "private, no-store" };

const nextConfig: NextConfig = {
  headers: async () => [
    { source: "/:path*", headers: SECURITY_HEADERS },
    // The others get theirs from the middleware.
    { source: OTHER_PATHS, headers: [{ key: "Content-Security-Policy", value: "frame-ancestors 'none'" }] },
    { source: "/finance", headers: [NEVER_STORED] },
    { source: "/:section(portal|admin|login)/:path*", headers: [NEVER_STORED, { key: "X-Robots-Tag", value: "noindex" }] },
    // Last, because of several rules for one header the last wins.
    { source: "/portal/leads/:id/id-scan", headers: Object.entries(SCAN_HEADERS).map(([key, value]) => ({ key, value })) },
  ],
  // Browsers and search engines also ask for this address without reading a page.
  rewrites: async () => [{ source: "/favicon.ico", destination: "/dealer-icon" }],
  // The host refuses a request over 4.5 MB. An ID scan may be 4 MB (MAX_SCAN_BYTES in src/credit/scan.ts).
  experimental: { serverActions: { bodySizeLimit: 4_500_000 } },
  distDir: isE2e ? ".next-e2e" : ".next",
  typescript: { tsconfigPath: isE2e ? "tsconfig.e2e.json" : "tsconfig.json" },
};

export default nextConfig;
