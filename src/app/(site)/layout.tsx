import type { Metadata } from "next";
import { DealerPhoneProvider } from "@/components/DealerPhone";
import { Footer } from "@/components/Footer";
import { Header } from "@/components/Header";
import { JsonLd } from "@/components/JsonLd";
import { currentDealer } from "@/dealers";
import { SHARE_PICTURE } from "@/dealers/share";
import { dealerJsonLd } from "@/inventory/json-ld";

/**
 * Seconds a request may take on the host, including what runs after the response. A form on any of these
 * pages starts `processLead`, whose longest run is about 46 seconds. Must stay below its LEASE_MS.
 */
export const maxDuration = 60;

/** For every page that doesn't say otherwise: what a link to it looks like in a message or a post. */
export const metadata: Metadata = { openGraph: { images: SHARE_PICTURE } };

export default async function SiteLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  const dealer = await currentDealer();
  return (
    <div className="flex min-h-dvh flex-col">
      <a
        href="#content"
        className="sr-only z-30 rounded-lg bg-ink px-4 py-3 font-medium text-bg focus:not-sr-only focus:fixed focus:top-2 focus:left-2"
      >
        Skip to content
      </a>
      <Header dealer={dealer} />
      <main id="content" className="grow overflow-x-clip">
        <DealerPhoneProvider phone={dealer.phone}>{children}</DealerPhoneProvider>
      </main>
      <Footer dealer={dealer} />
      <JsonLd data={dealerJsonLd(dealer)} />
    </div>
  );
}
