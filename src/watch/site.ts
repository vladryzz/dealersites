import { hasSecret } from "@/auth/secret";
import { keyState } from "@/credit/key-check";
import { isScanStorageSet } from "@/credit/storage";
import { unusualOpenings } from "./openings";
import { scanStorageBrokenSince } from "./storage-test";
import { openingWords, SITE_WORDS, type SiteTrouble, type Trouble, type TroubleWords } from "./troubles";

/** What is wrong for every dealer at once, besides the jobs. Missing settings only matter in production. */
export async function siteTroubles(now: Date): Promise<Trouble[]> {
  const troubles: Trouble[] = [];
  const add = (kind: SiteTrouble, words: TroubleWords, since = now, count: number | null = null) =>
    troubles.push({ key: `all:${kind}`, since, count, words });
  const isLive = process.env.NODE_ENV === "production";

  const key = await keyState();
  if (key === "wrong") add("key-wrong", SITE_WORDS["key-wrong"]);
  if (key === "missing" && isLive) add("key-missing", SITE_WORDS["key-missing"]);
  const brokenSince = await scanStorageBrokenSince();
  if (brokenSince || (isLive && !isScanStorageSet())) add("scan-storage", SITE_WORDS["scan-storage"], brokenSince ?? now);
  if (!hasSecret()) add("session-secret", SITE_WORDS["session-secret"]);
  const openings = await unusualOpenings({ role: "OWNER" }, now);
  if (openings) add("owner-openings", openingWords(openings, "An owner's login"), now, openings);
  return troubles;
}
