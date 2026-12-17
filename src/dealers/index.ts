import { headers } from "next/headers";
import { notFound } from "next/navigation";
import { aamotorpdx } from "./aamotorpdx";
import { withFacts } from "./format";
import { hostName } from "./host";
import { DealerConfigSchema, type DealerConfig } from "./schema";

export type { DealerConfig } from "./schema";

/** Parsing at load fails fast on a bad config (and on placeholders in production). */
const dealers: DealerConfig[] = [aamotorpdx].map((d) => withFacts(DealerConfigSchema.parse(d)));

export function allDealers(): DealerConfig[] {
  return dealers;
}

export function getDealer(slug: string): DealerConfig {
  const dealer = dealers.find((d) => d.slug === slug);
  if (!dealer) throw new Error(`Unknown dealer slug: ${slug}`);
  return dealer;
}

const normalizeHost = (host: string) => hostName(host).replace(/^www\./, "");

/** Maps a Host header to a dealer. Returns null for any unknown host; there is no fallback. */
export function resolveDealer(host: string): DealerConfig | null {
  const h = normalizeHost(host);
  if (!h) return null;
  return (
    dealers.find((d) => d.domains.some((domain) => normalizeHost(domain) === h) || h === `${d.slug}.localhost`) ??
    null
  );
}

/** The dealer whose site this is, or null on the platform host. */
export async function siteDealer(): Promise<DealerConfig | null> {
  const slug = (await headers()).get("x-dealer-slug");
  return dealers.find((d) => d.slug === slug) ?? null;
}

/** For server components: the dealer the middleware resolved for this request. */
export async function currentDealer(): Promise<DealerConfig> {
  return (await siteDealer()) ?? notFound();
}
