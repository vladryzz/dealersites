import type { Metadata } from "next";
import { Geist } from "next/font/google";
import type { CSSProperties } from "react";
import { siteDealer } from "@/dealers";
import { accentTheme, siteUrl } from "@/dealers/format";
import "./globals.css";

const geist = Geist({ variable: "--font-geist-sans", subsets: ["latin"] });

const icons = { icon: "/dealer-icon", apple: "/dealer-icon" };

/** For the platform's own pages, which belong to no dealer's site. */
const PLATFORM_ACCENT = "#e8590c";

export async function generateMetadata(): Promise<Metadata> {
  const dealer = await siteDealer();
  if (!dealer) return { title: { default: "Dealer portal", template: "%s | Dealer portal" }, icons, robots: { index: false } };
  return {
    metadataBase: new URL(siteUrl(dealer)),
    title: { default: dealer.name, template: `%s | ${dealer.name}` },
    description: dealer.tagline,
    icons,
  };
}

export default async function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  const { light, dark } = accentTheme((await siteDealer())?.brand.accent ?? PLATFORM_ACCENT);
  const accentVariables = {
    "--dealer-accent-light": light.fill,
    "--dealer-accent-light-ink": light.ink,
    "--dealer-accent-dark": dark.fill,
    "--dealer-accent-dark-ink": dark.ink,
  } as CSSProperties;
  return (
    <html lang="en" className={geist.variable} style={accentVariables}>
      <body className="font-sans antialiased">{children}</body>
    </html>
  );
}
