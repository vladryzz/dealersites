import type { Metadata } from "next";
import { Geist } from "next/font/google";
import type { CSSProperties } from "react";
import { currentDealer } from "@/dealers";
import { accentInk, siteUrl } from "@/dealers/format";
import "./globals.css";

const geist = Geist({ variable: "--font-geist-sans", subsets: ["latin"] });

export async function generateMetadata(): Promise<Metadata> {
  const dealer = await currentDealer();
  return {
    metadataBase: new URL(siteUrl(dealer)),
    title: { default: dealer.name, template: `%s | ${dealer.name}` },
    description: dealer.tagline,
  };
}

export default async function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  const { accent } = (await currentDealer()).brand;
  return (
    <html
      lang="en"
      className={geist.variable}
      style={{ "--accent": accent, "--accent-ink": accentInk(accent) } as CSSProperties}
    >
      <body className="font-sans antialiased">{children}</body>
    </html>
  );
}
