import type { Metadata } from "next";
import { Geist } from "next/font/google";
import type { CSSProperties } from "react";
import { siteDealer } from "@/dealers";
import { accentFill, siteUrl } from "@/dealers/format";
import "./globals.css";

const geist = Geist({ variable: "--font-geist-sans", subsets: ["latin"] });

const icons = { icon: "/dealer-icon", apple: "/dealer-icon" };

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
  const dealer = await siteDealer();
  const accent = dealer?.brand.accent ? accentFill(dealer.brand.accent) : null;
  const accentVariables = accent
    ? ({ "--dealer-accent": accent.fill, "--dealer-accent-hover": accent.hover, "--dealer-accent-ink": accent.ink } as CSSProperties)
    : undefined;
  return (
    <html lang="en" className={geist.variable} style={accentVariables} data-site={dealer ? "" : undefined}>
      <body className="font-sans antialiased">{children}</body>
    </html>
  );
}
