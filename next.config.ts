import type { NextConfig } from "next";

// The e2e run builds into its own folder, so it never disturbs a running `pnpm dev`.
const isE2e = process.env.E2E_BUILD === "1";

const nextConfig: NextConfig = {
  distDir: isE2e ? ".next-e2e" : ".next",
  typescript: { tsconfigPath: isE2e ? "tsconfig.e2e.json" : "tsconfig.json" },
};

export default nextConfig;
